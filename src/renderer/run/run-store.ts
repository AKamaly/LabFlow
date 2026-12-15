// The renderer side of runs: start, abort, Run Continuously, live indicator values, dialogs and
// camera requests from the engine. Main locks the doc while it runs; the mirror's `running` flag makes the
// diagram and panel read-only.
import { create } from 'zustand';
import type { EngineEvent, RunStatus, UiEventRegistration } from '../../engine/contracts';
import { applyPanelAction, applyPanelProp, type RunProps, type UiEventOut } from '../panel/run-panel';
import type { CameraRequest } from '../../engine/registry';
import { handleCameraRequest } from '../camera';
import { useDebug } from './debug-store';
import { useMirror } from '../store/mirror';
import { nextRunAction, runState, type EngineRunState } from './run-state';
import { commitFocusedField } from '../shell/realms';
import { t } from '../i18n';

export interface DocRun {
  runId: string | null;
  root: string | null;
  engine: EngineRunState;
  continuous: boolean;
  abortRequested: boolean;
  startedAt: number;
  /** Bumps on every indicator write, so a chart appends equal consecutive values. */
  tick: number;
  /** I7: per item, bumped on each engine write to that item. A chart appends once per write of its own. */
  ticks?: Record<string, number>;
  /** I7: the run that just ended, so a chart keeps its history until the next run starts. */
  lastRunId?: string | null;
  /** This run is the next iteration of Run Continuously (probe values are kept across iterations). */
  rerun?: boolean;
  lastStatus?: RunStatus;
  /** The run carries a debug controller, so it can pause. */
  debug?: boolean;
  /** The panel events this run's event structures handle (from `started`). */
  registered?: UiEventRegistration[];
  /** Property-node overrides of the root panel's items, cleared when the run ends. */
  runProps?: RunProps;
  chartClears?: Record<string, number>;
  focusItem?: { itemId: string; seq: number };
}

export interface RunDialog { runId: string; reqId: string; kind: 'message' | 'confirm' | 'prompt'; text: string; options: Record<string, unknown> }

export interface RunLogLine { at: number; docId: string; text: string; tone: 'info' | 'bad' }

interface RunStore {
  byDoc: Record<string, DocRun>;
  runToDoc: Record<string, string>;
  /** Control values set on the panel, by doc then item id. Sent with the next run and live during one. */
  controls: Record<string, Record<string, unknown>>;
  dialogs: RunDialog[];
  log: RunLogLine[];
}

export const useRun = create<RunStore>()(() => ({ byDoc: {}, runToDoc: {}, controls: {}, dialogs: [], log: [] }));

let runSeq = 0;

const idle = (): DocRun => ({ runId: null, root: null, engine: 'idle', continuous: false, abortRequested: false, startedAt: 0, tick: 0, debug: false,
  registered: [], runProps: {}, chartClears: {}, ticks: {}, rerun: false });

function patchDoc(docId: string, patch: Partial<DocRun>): void {
  useRun.setState((s) => ({ byDoc: { ...s.byDoc, [docId]: { ...(s.byDoc[docId] ?? idle()), ...patch } } }));
}

function log(docId: string, text: string, tone: RunLogLine['tone'] = 'info'): void {
  useRun.setState((s) => ({ log: [...s.log.slice(-499), { at: Date.now(), docId, text, tone }] }));
}

export function docRun(docId: string): DocRun {
  return useRun.getState().byDoc[docId] ?? idle();
}

/** Run (Cmd+R) or Run Continuously (Cmd+Shift+R). A broken program opens the Errors list instead. */
export async function startRun(docId: string, continuous = false, opts: { startPaused?: boolean; rerun?: boolean } = {}): Promise<void> {
  let m = useMirror.getState();
  if (docRun(docId).engine !== 'idle') return;
  // I12: a value still being typed into a control commits first (Cmd+R does not blur the field).
  commitFocusedField();
  // Run right after a program opens can beat the first compile (useCompileOnEdit waits 150 ms): compile now and use
  // that result, instead of refusing with "still being checked".
  if (!m.compile[docId] && window.lf.doc?.compile) {
    const r = await window.lf.doc.compile(docId).catch(() => null);
    if (r && !useMirror.getState().compile[docId]) useMirror.getState().setCompile(docId, r);
    m = useMirror.getState();
    if (docRun(docId).engine !== 'idle') return;
  }
  if (runState(m.compile[docId], 'idle') === 'broken') {
    m.showBottom('errors');
    m.toast(m.compile[docId] ? t('runStore.fixTheErrorsBeforeYou') : t('runStore.theProgramIsStillBeing'), 'bad');
    return;
  }
  m.setRunning(docId, true);
  useMirror.setState((s) => ({ runValues: { ...s.runValues, [docId]: {} } }));
  // The run id is picked here so events that beat the IPC reply still find their doc.
  const runId = `r${Date.now().toString(36)}${(++runSeq).toString(36)}`;
  useRun.setState((s) => ({ runToDoc: { ...s.runToDoc, [runId]: docId } }));
  patchDoc(docId, { engine: 'running', continuous, abortRequested: false, startedAt: Date.now(), tick: 0, ticks: {}, runId,
    rerun: !!opts.rerun, root: useMirror.getState().paths[docId] ?? `untitled:${docId}` });
  // I21: Highlight Flow, breakpoints and probes ride on the run request; a plain run carries no debug field.
  const debug = useDebug.getState().runField(!!opts.startPaused);
  const r = await window.lf.run.start(docId, useRun.getState().controls[docId] ?? {}, { runId, ...(debug ? { debug } : {}) });
  if (!r.ok) {
    useRun.setState((s) => {
      const { [runId]: _gone, ...runToDoc } = s.runToDoc;
      return { runToDoc };
    });
    patchDoc(docId, idle());
    m.setRunning(docId, false);
    m.toast(r.error, 'bad');
    log(docId, r.error, 'bad');
    return;
  }
  if (debug) patchDoc(docId, { debug: true });
  if (r.value.runId !== runId) useRun.setState((s) => ({ runToDoc: { ...s.runToDoc, [r.value.runId]: docId } }));
  if (docRun(docId).runId === runId) patchDoc(docId, { runId: r.value.runId, root: r.value.root });
}

/**
 * I19: a run main started for this doc. The run bar, panel and lock follow it, as for a run
 * started here (I6): the editors lock and the last run's values clear, so no old measurement shows as current.
 */
export function adoptRun(docId: string, runId: string, root: string): void {
  if (useRun.getState().runToDoc[runId]) return;
  useRun.setState((s) => ({ runToDoc: { ...s.runToDoc, [runId]: docId } }));
  useMirror.getState().setRunning(docId, true);
  useMirror.setState((s) => ({ runValues: { ...s.runValues, [docId]: {} } }));
  patchDoc(docId, { engine: 'running', continuous: false, abortRequested: false, startedAt: Date.now(), tick: 0, ticks: {}, runId, root,
    debug: false, rerun: false });
}

export function abortRun(docId: string): void {
  const r = docRun(docId);
  if (!r.runId) {
    if (r.continuous) patchDoc(docId, { continuous: false });
    useMirror.getState().toast(t('runStore.nothingIsRunning'));
    return;
  }
  patchDoc(docId, { abortRequested: true });
  void window.lf.engine.send({ t: 'abort', runId: r.runId });
}

/**
 * Pause and resume (I21). The engine pauses only runs that carry a debug controller (Highlight Flow, a breakpoint
 * or a probe); a plain run says so.
 */
export function togglePause(docId: string): void {
  const r = docRun(docId);
  if (!r.runId) {
    useMirror.getState().toast(t('runStore.nothingIsRunning'));
    return;
  }
  const d = useDebug.getState();
  // I8: pause and resume act on this doc's run, never on whichever run the debug view followed last.
  if (r.engine === 'paused' || d.pausedRuns[r.runId]) {
    d.resume(r.runId);
    patchDoc(docId, { engine: 'running' });
    return;
  }
  if (!r.debug) {
    useMirror.getState().toast(t('runStore.pauseWorksOnRunsWith'));
    return;
  }
  d.pause(r.runId);
}

/** Step Over, Into or Out. With nothing running, the run starts paused before its first node. */
export async function stepRun(docId: string, kind: 'over' | 'into' | 'out'): Promise<void> {
  const runId = docRun(docId).runId;
  if (runId && useDebug.getState().step(kind, runId)) {
    patchDoc(docId, { engine: 'running' });
    return;
  }
  if (docRun(docId).engine !== 'idle') return;
  if (kind === 'out') {
    useMirror.getState().toast(t('runStore.nothingIsRunningToStep'));
    return;
  }
  await startRun(docId, false, { startPaused: true });
}

/** A control changed on the panel: kept for the next run, and sent to the engine when one is going. */
export function setControlValue(docId: string, itemId: string, value: unknown): void {
  useRun.setState((s) => ({ controls: { ...s.controls, [docId]: { ...(s.controls[docId] ?? {}), [itemId]: value } } }));
  const r = docRun(docId);
  if (r.runId && r.root) void window.lf.engine.send({ t: 'setControl', runId: r.runId, program: r.root, callPath: '', itemId, value });
}

export function answerDialog(reqId: string, value: unknown): void {
  const d = useRun.getState().dialogs.find((x) => x.reqId === reqId);
  useRun.setState((s) => ({ dialogs: s.dialogs.filter((x) => x.reqId !== reqId) }));
  if (d) void window.lf.engine.send({ t: 'dialogResult', runId: d.runId, reqId, value });
}

async function answerCamera(runId: string, reqId: string, req: CameraRequest): Promise<void> {
  try {
    const reply = await handleCameraRequest(req);
    await window.lf.engine.send({ t: 'cameraResult', runId, reqId, reply });
  } catch (e) {
    await window.lf.engine.send({ t: 'cameraResult', runId, reqId, error: e instanceof Error ? e.message : String(e) });
  }
}

/** A panel event a running event structure handles goes to the engine. */
export function sendUiEvent(docId: string, out: UiEventOut): void {
  const r = docRun(docId);
  if (!r.runId || !r.root) return;
  void window.lf.engine.send({ t: 'uiEvent', runId: r.runId, program: r.root, callPath: '', ...out });
}

/** A property the user changed in a panel view (a graph's cursors) goes to the running program. */
export function sendUiProp(docId: string, itemId: string, prop: string, value: unknown): void {
  const r = docRun(docId);
  if (!r.runId || !r.root) return;
  void window.lf.engine.send({ t: 'uiProp', runId: r.runId, program: r.root, callPath: '', itemId, prop, value });
}

/** Clear a chart, focus an item, or save an item's image (answered with panelActionResult). */
async function onPanelAction(docId: string, run: DocRun, e: Extract<EngineEvent, { t: 'panelAction' }>): Promise<void> {
  const answer = (ok: boolean, error?: string) => {
    if (e.reqId) void window.lf.engine.send({ t: 'panelActionResult', runId: e.runId, reqId: e.reqId, ok, ...(error ? { error } : {}) });
  };
  if (e.callPath !== '' || (run.root && e.program !== run.root)) {
    answer(false, t('runStore.saveImageWorksOnThe'));
    return;
  }
  if (e.action === 'clearChart') patchDoc(docId, { chartClears: applyPanelAction(run.chartClears ?? {}, e) });
  else if (e.action === 'focus') patchDoc(docId, { focusItem: { itemId: e.itemId, seq: (run.focusItem?.seq ?? 0) + 1 } });
  else if (e.action === 'exportImage') {
    const el = typeof document === 'undefined' ? null : document.querySelector(`[data-testid="panel-surface"] [data-id="${CSS.escape(e.itemId)}"]`);
    if (!el || !e.path) {
      answer(false, el ? t('runStore.saveImageNeedsAFile') : t('runStore.theItemIsNotOn'));
      return;
    }
    const b = el.getBoundingClientRect();
    const r = await window.lf.capture.image({ x: b.x, y: b.y, width: b.width, height: b.height }, e.path);
    answer(r.ok, r.ok ? undefined : r.error);
    return;
  }
  answer(true);
}

/** Applies one engine event. Events for runs this window did not start are ignored. */
export function onEngineEvent(e: EngineEvent): void {
  if (!('runId' in e)) return;
  // I21: the debug view follows the runs this window knows (highlight, probes, paused marker).
  const docId = useRun.getState().runToDoc[e.runId];
  if (!docId) return;
  const run = docRun(docId);
  useDebug.getState().onEngineEvent(e, { keepWires: !!run.rerun });
  switch (e.t) {
    case 'started':
      if (e.registered?.length) patchDoc(docId, { registered: e.registered });
      return;
    case 'panelProp':
      if (e.callPath !== '' || (run.root && e.program !== run.root)) return;
      patchDoc(docId, { runProps: applyPanelProp(run.runProps ?? {}, e) });
      return;
    case 'panelAction':
      void onPanelAction(docId, run, e);
      return;
    case 'indicator':
      if (e.callPath !== '' || (run.root && e.program !== run.root)) return;
      useMirror.setState((s) => ({ runValues: { ...s.runValues, [docId]: { ...(s.runValues[docId] ?? {}), [e.itemId]: e.value } } }));
      patchDoc(docId, { tick: run.tick + 1, ticks: { ...(run.ticks ?? {}), [e.itemId]: (run.ticks?.[e.itemId] ?? 0) + 1 } });
      // I9: the engine wrote a control (panel.write): that is now the control's value, here and for the next run.
      if (useMirror.getState().docs[docId]?.panel.items.some((p) => p.id === e.itemId && p.role === 'control')) {
        useRun.setState((s) => ({ controls: { ...s.controls, [docId]: { ...(s.controls[docId] ?? {}), [e.itemId]: e.value } } }));
      }
      return;
    case 'log':
      log(docId, e.text);
      return;
    case 'paused':
      patchDoc(docId, { engine: 'paused' });
      return;
    case 'dialog':
      if (e.kind === 'file') {
        const mode = (e.options['mode'] as 'open' | 'save' | 'folder' | undefined) ?? 'open';
        void window.lf.dialog.file(mode, e.text || undefined).then((p) =>
          window.lf.engine.send({ t: 'dialogResult', runId: e.runId, reqId: e.reqId, value: p }));
        return;
      }
      useRun.setState((s) => ({ dialogs: [...s.dialogs, { runId: e.runId, reqId: e.reqId, kind: e.kind as RunDialog['kind'], text: e.text, options: e.options }] }));
      return;
    case 'camera':
      void answerCamera(e.runId, e.reqId, e.req);
      return;
    case 'finished': {
      const final = e.indicators[run.root ?? ''];
      useRun.setState((s) => {
        const { [e.runId]: _gone, ...runToDoc } = s.runToDoc;
        return { runToDoc, dialogs: s.dialogs.filter((d) => d.runId !== e.runId) };
      });
      if (final) useMirror.setState((s) => ({ runValues: { ...s.runValues, [docId]: { ...(s.runValues[docId] ?? {}), ...final } } }));
      const status = e.result.status;
      const secs = (e.result.durationMs / 1000).toFixed(2);
      if (status === 'error' && e.result.error) {
        useMirror.getState().toast(e.result.error.message, 'bad');
        log(docId, `Run failed after ${secs} s: ${e.result.error.message}`, 'bad');
      } else {
        log(docId, status === 'ok' ? `Run finished in ${secs} s.` : status === 'aborted' ? 'Run aborted.' : 'Run stopped.');
        // An abort main had to force (the engine was restarted) says why.
        if (status === 'aborted' && e.result.error?.message) {
          useMirror.getState().toast(e.result.error.message);
          log(docId, e.result.error.message);
        }
      }
      const again = nextRunAction(run, status) === 'rerun';
      patchDoc(docId, { ...idle(), lastStatus: status, tick: run.tick, ticks: run.ticks ?? {}, lastRunId: run.runId });
      useMirror.getState().setRunning(docId, false);
      if (again) void startRun(docId, true, { rerun: true });
      return;
    }
    default:
  }
}

// The engine server: pure Node, no Electron. host-entry.ts wires it to the utility process's parentPort.
// It compiles and runs programs, coalesces indicator updates, and answers dialog, io and discover requests.
import type { ProgramDoc } from '../shared/model/types';
import { registerClassDocs } from '../shared/model/classdoc';
import { compile, type CompileOptions } from './compile';
import type { Clock } from './clock';
import { toPlainValue } from '../shared/types/variant';
import { chartPropNormalise, isAppendingChart, isChartPropName, isUiProp } from '../shared/charts';
import type { DebugController, DiscoveredResource, EngineEvent, EngineRequest, RunEvent, RunHandle, RunIO, RunSecrets } from './contracts';
import { NodeRegistry, type CameraReply, type CameraRequest, type SessionPoolLike } from './registry';
import { applyRunSecrets, cleanupRun } from './run-env';
import type { PackHost } from './packs/host';
import { catalogPorts, describe, describeControls } from '../shared/catalog';
import { run } from './scheduler';
import { runTests } from './testing/runner';
import { registeredEvents, UiEventHub } from './ui-events/hub';

export interface DebugConfig { highlightMs: number; breakpoints: string[]; probes: string[] }

export interface EngineServerDeps {
  /** The node catalog. host-entry passes the real one; tests pass fakes. */
  registry?: NodeRegistry;
  /** A fresh session pool for one run (or one io request), with the project's aliases. */
  sessions?: (aliases: Record<string, string>) => SessionPoolLike;
  /** Lists instruments. Without it only the simulated instruments are listed. */
  discover?: () => Promise<DiscoveredResource[]>;
  /** USB DAQ devices by vendor id (USB DAQ). Without it the list is empty. */
  daqDevices?: () => Promise<import('../io/daq/usb-daq').UsbDaqDevice[]>;
  clock?: Clock;
  /** The DebugController plugs in here. Called only for runs that ask for debugging. */
  createDebug?: (cfg: DebugConfig, emit: (e: RunEvent) => void) => DebugController;
  /** Without it, printing asks the host with a `printPdf` event and waits for `printPdfResult`. */
  printToPdf?: (html: string, absPath: string) => Promise<void>;
  /** Without it, camera access asks the host with a `camera` event and waits for `cameraResult`. */
  camera?: (req: CameraRequest) => Promise<CameraReply>;
  /** Indicator coalescing window. Default 16 ms. */
  flushMs?: number;
  /**
   * Releases what a run left open: sessions, Modbus, network, handles, sync objects, bridges (run-env.ts).
   * Called on abort and again when the run ends (it is idempotent). Returns failure messages for the run log.
   */
  cleanup?: (runId: string, sessions: SessionPoolLike, othersRunning: boolean) => Promise<string[]>;
  /** Installs a run's DB aliases and bridge tokens. Default: run-env.ts applyRunSecrets. */
  applySecrets?: (secrets: RunSecrets) => void;
  /** I17: the engine's packs. When given, its registry is the catalog (unless `registry` is also given). */
  packs?: PackHost;
  /** Compile options for one run, such as the packed-library resolver. */
  compileOptions?: (req: { aliases: Record<string, string>; libraries?: Record<string, string> }) => CompileOptions;
}

export const SIM_RESOURCES: DiscoveredResource[] = [
  { resource: 'SIM::DMM', via: 'sim', description: 'Simulated digital multimeter' },
  { resource: 'SIM::PSU', via: 'sim', description: 'Simulated power supply' },
  { resource: 'SIM::SCOPE', via: 'sim', description: 'Simulated oscilloscope' },
];

/** How long a finished run waits for its sessions to close before it reports. */
const CLOSE_GRACE_MS = 1000;

function noSessions(): SessionPoolLike {
  const no = async (): Promise<never> => {
    throw new Error('Instruments are not available in this engine.');
  };
  return { open: no, query: no, write: no, read: no, close: async () => {}, closeAll: async () => {}, clear: no, discover: async () => [],
    info: () => ({ resource: '', simulated: false }) };
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

interface Pending { program: string; callPath: string; itemId: string; value?: unknown; append?: unknown[] }
type PropEvent = Extract<RunEvent, { t: 'panelProp' }>;

/** Latest value wins per (program, callPath, itemId); chart items keep every point, in order. */
class IndicatorCoalescer {
  private pending = new Map<string, Pending>();
  private props = new Map<string, PropEvent>();   // Latest wins per (program, callPath, itemId, prop)
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private runId: string, private post: (e: EngineEvent) => void, private flushMs: number,
    private isChart: (program: string, itemId: string) => boolean) {}

  push(program: string, callPath: string, itemId: string, value: unknown): void {
    const key = `${program}\0${callPath}\0${itemId}`;
    let p = this.pending.get(key);
    if (!p) this.pending.set(key, (p = { program, callPath, itemId }));
    if (this.isChart(program, itemId)) (p.append ??= []).push(value);
    else p.value = value;
    this.timer ??= setTimeout(() => this.flush(), this.flushMs);
  }

  pushProp(e: PropEvent): void {
    this.props.set(`${e.program}\0${e.callPath}\0${e.itemId}\0${e.prop}`, e);
    this.timer ??= setTimeout(() => this.flush(), this.flushMs);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) {
      this.post({ runId: this.runId, t: 'indicator', program: p.program, callPath: p.callPath, itemId: p.itemId,
        value: toPlainValue(p.append ? { append: p.append } : p.value) });
    }
    const props = [...this.props.values()];
    this.props.clear();
    for (const e of props) this.post({ runId: this.runId, ...e });
  }
}

/** Probed wire values: latest value per (program, path, wireId) per window, so a probe in a tight loop cannot flood. */
class WireCoalescer {
  private pending = new Map<string, Extract<RunEvent, { t: 'wire' }>>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private runId: string, private post: (e: EngineEvent) => void, private flushMs: number) {}

  push(e: Extract<RunEvent, { t: 'wire' }>): void {
    const key = `${e.program}\0${e.path}\0${e.wireId}`;
    this.pending.delete(key);   // re-insert so the order follows the latest value
    this.pending.set(key, e);
    this.timer ??= setTimeout(() => this.flush(), this.flushMs);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const e of all) this.post({ runId: this.runId, ...e, value: toPlainValue(e.value) });
  }
}

interface RunState {
  handle: RunHandle;
  controls: Record<string, Record<string, unknown>>;
  dialogs: Map<string, (value: unknown) => void>;
  /** printPdf and camera requests waiting for the host. */
  hostCalls: Map<string, { resolve(v: unknown): void; reject(e: Error): void }>;
  debug?: DebugController;
  sessions: SessionPoolLike;
  /** Panel events for this run's event structures. */
  hub: UiEventHub;
  itemOf(program: string, itemId: string): { kind: string; role?: string; value?: unknown; props: Record<string, unknown> } | undefined;
  /** The window moved a property it shares with the program (cursors). */
  uiProps(program: string, callPath: string, itemId: string, prop: string, value: unknown): void;
}

export function createEngineServer(post: (e: EngineEvent) => void, deps: EngineServerDeps = {}): { handle(req: EngineRequest): void } {
  const registry = deps.registry ?? deps.packs?.registry ?? new NodeRegistry();
  const makeSessions = deps.sessions ?? (() => noSessions());
  const flushMs = deps.flushMs ?? 16;
  const runs = new Map<string, RunState>();
  const startedRuns = new Set<string>();   // runs whose `started` went out during startRun (startRunSafely)
  const cleanup = deps.cleanup ?? cleanupRun;
  const applySecrets = deps.applySecrets ?? applyRunSecrets;
  const runCleanup = async (runId: string, sessions: SessionPoolLike): Promise<string[]> => {
    try {
      return await cleanup(runId, sessions, [...runs.keys()].some((id) => id !== runId));
    } catch (e) {
      return [messageOf(e)];
    }
  };

  const startRun = (req: Extract<EngineRequest, { t: 'run' }>): void => {
    const { runId } = req;
    if (runs.has(runId)) return;
    const docs: Record<string, ProgramDoc> = req.docs;
    applySecrets(req.secrets ?? {});
    registerClassDocs(docs);   // .lfclass docs travel beside the programs
    const c = compile(req.root, (p) => docs[p], registry,
      { ...deps.compileOptions?.({ aliases: req.aliases ?? {}, ...(req.libraries ? { libraries: req.libraries } : {}) }), getType: (p) => req.types?.[p], globals: (p) => req.globals?.[p] });
    const registered = c.ok ? registeredEvents(c.graph) : [];
    startedRuns.add(runId);
    post(registered.length ? { t: 'started', runId, registered } : { t: 'started', runId });
    if (!c.ok) {
      const e = c.errors[0];
      post({ t: 'finished', runId, indicators: {},
        result: { status: 'error', error: { program: e.program, path: e.frame, nodeId: e.nodeId ?? '', message: e.message }, durationMs: 0 } });
      return;
    }

    const kinds = new Map<string, Map<string, { kind: string; role?: string; value?: unknown; props: Record<string, unknown> }>>();
    for (const [path, doc] of Object.entries(docs)) if (doc.panel) kinds.set(path, new Map(doc.panel.items.map((i) => [i.id, i])));
    const itemOf = (program: string, itemId: string) => kinds.get(program)?.get(itemId);
    const coalescer = new IndicatorCoalescer(runId, post, flushMs, (p, i) => isAppendingChart(itemOf(p, i)?.kind ?? ''));
    // Properties the window changes too (cursors), latest from the program or the user.
    const uiProps = new Map<string, unknown>();
    const uiKey = (program: string, callPath: string, itemId: string, prop: string) => `${program}\0${callPath}\0${itemId}\0${prop}`;
    const wires = new WireCoalescer(runId, post, flushMs);
    const controls: Record<string, Record<string, unknown>> = {};
    for (const [p, vals] of Object.entries(req.controls ?? {})) controls[p] = { ...vals };
    const indicators: Record<string, Record<string, unknown>> = {};
    const dialogs = new Map<string, (value: unknown) => void>();
    const hostCalls: RunState['hostCalls'] = new Map();
    let hostSeq = 0;
    const askHost = <T>(make: (reqId: string) => EngineEvent): Promise<T> => new Promise<T>((resolve, reject) => {
      const reqId = `${runId}:h${++hostSeq}`;
      hostCalls.set(reqId, { resolve: resolve as (v: unknown) => void, reject });
      post(make(reqId));
    });
    const sessions = makeSessions(req.aliases ?? {});
    let dialogSeq = 0;
    let debug: DebugController | undefined;
    const hub = new UiEventHub(c.graph);

    const emit = (e: RunEvent): void => {
      switch (e.t) {
        case 'indicator':
          coalescer.push(e.program, e.callPath, e.itemId, e.value);
          return;
        case 'node':
          // Node events draw Highlight Flow only; without it (or without debugging) nothing needs them.
          if (debug && debug.highlightMs > 0) post({ runId, ...e });
          return;
        case 'wire':
          wires.push(e);
          return;
        case 'paused':
          // Probe and indicator values are current when the run stops at a node.
          wires.flush();
          coalescer.flush();
          post({ runId, ...e });
          return;
        case 'panelProp':
          if (isUiProp(e.prop)) uiProps.set(uiKey(e.program, e.callPath, e.itemId, e.prop), e.value);
          coalescer.pushProp(e);
          return;
        default:
          post({ runId, ...e });
      }
    };

    const io: RunIO = {
      readControl(program, callPath, itemId) {
        const vals = controls[program];
        const v = vals?.[itemId];
        const item = itemOf(program, itemId);
        if (v === true && item && (item.kind === 'button' || item.kind === 'toggle') && item.props['mechanical'] === 'latch') {
          vals[itemId] = false;   // a latch resets after each read
          coalescer.push(program, callPath, itemId, false);
        }
        return v;
      },
      writeIndicator(program, callPath, itemId, value) {
        if (callPath === '') (indicators[program] ??= {})[itemId] = value;
      },
      writeControl(program, callPath, itemId, value) {
        if (callPath === '') (controls[program] ??= {})[itemId] = value;
      },
      readIndicator(program, callPath, itemId) {
        return callPath === '' ? indicators[program]?.[itemId] : undefined;
      },
      readUiProp(program, callPath, itemId, prop) {
        return uiProps.get(uiKey(program, callPath, itemId, prop));
      },
      emit,
      ui: {
        dialog: (kind, text, options) => new Promise((resolve) => {
          const reqId = `${runId}:d${++dialogSeq}`;
          dialogs.set(reqId, resolve);
          post({ t: 'dialog', runId, reqId, kind, text, options });
        }),
        printToPdf: deps.printToPdf ?? ((html, path) => askHost<void>((reqId) => ({ t: 'printPdf', runId, reqId, html, path }))),
        camera: deps.camera ?? ((r) => askHost<CameraReply>((reqId) => ({ t: 'camera', runId, reqId, req: r }))),
        events: hub,
        panelAction: (a) => {
          if (a.action !== 'exportImage') {
            post({ t: 'panelAction', runId, ...a });
            return Promise.resolve();
          }
          return askHost<void>((reqId) => ({ t: 'panelAction', runId, reqId, ...a }));
        },
      },
      sessions,
    };

    if (req.debug && deps.createDebug) debug = deps.createDebug(req.debug, emit);
    const handle = run(c.graph, io, runId, { clock: deps.clock, debug, ...(req.seed !== undefined ? { seed: req.seed } : {}) });
    runs.set(runId, { handle, controls, dialogs, hostCalls, debug, sessions, hub, itemOf, uiProps: (program, callPath, itemId, prop, value) => {
      if (!isUiProp(prop) || !isChartPropName(prop) || !itemOf(program, itemId)) return;
      try {
        uiProps.set(uiKey(program, callPath, itemId, prop), chartPropNormalise(prop, value));
      } catch {
        // A malformed value from the window is dropped; the program keeps reading the last good one.
      }
    } });

    void handle.done.then(async (result) => {
      dialogs.clear();
      for (const c of hostCalls.values()) c.reject(new Error('The run ended.'));
      hostCalls.clear();
      let grace: ReturnType<typeof setTimeout> | undefined;
      const failures = await Promise.race([runCleanup(runId, sessions),
        new Promise<string[]>((r) => { grace = setTimeout(() => r([]), CLOSE_GRACE_MS); })]);
      clearTimeout(grace);
      coalescer.flush();
      wires.flush();
      for (const f of failures) post({ t: 'log', runId, text: `Cleanup: ${f}` });
      runs.delete(runId);
      post({ t: 'finished', runId, result, indicators: toPlainValue(indicators) as typeof indicators });
    });
  };

  const ioRequest = async (req: Extract<EngineRequest, { t: 'io' }>): Promise<void> => {
    const pool = makeSessions({});
    const ac = new AbortController();
    try {
      const id = await pool.open(req.resource, { timeoutMs: req.timeoutMs });
      try {
        if (req.read) {
          post({ t: 'ioResult', reqId: req.reqId, ok: true, data: await pool.query(id, req.command, ac.signal) });
        } else {
          await pool.write(id, req.command, ac.signal);
          post({ t: 'ioResult', reqId: req.reqId, ok: true, data: '' });
        }
      } finally {
        await pool.close(id).catch(() => {});
      }
    } catch (e) {
      post({ t: 'ioResult', reqId: req.reqId, ok: false, error: messageOf(e) });
    }
  };

  const packsRequest = async (req: Extract<EngineRequest, { t: 'packs' }>): Promise<void> => {
    const host = deps.packs;
    const catalog = () => ({ nodes: describe(registry), controls: host ? describeControls(host.controls) : [] });
    if (!host) {
      post({ t: 'packsResult', reqId: req.reqId, error: 'This engine has no packs.', packs: [], ...catalog() });
      return;
    }
    if (runs.size) {
      post({ t: 'packsResult', reqId: req.reqId, error: 'Stop the running program first, then change packs.', packs: host.packs(), ...catalog() });
      return;
    }
    try {
      await host.reload({ dirs: req.dirs, disabled: req.disabled });
      post({ t: 'packsResult', reqId: req.reqId, packs: host.packs(), ...catalog() });
    } catch (e) {
      post({ t: 'packsResult', reqId: req.reqId, error: messageOf(e), packs: host.packs(), ...catalog() });
    }
  };

  // A throw while starting a run (I6) must not escape the port handler: the renderer would stay "Running" or the
  // engine process would die. The run gets started (if not yet posted) and finished with the error.
  const startRunSafely = (req: Extract<EngineRequest, { t: 'run' }>): void => {
    try {
      startRun(req);
    } catch (e) {
      if (runs.has(req.runId)) return;   // it is running; the run's own error path reports later failures
      if (!startedRuns.has(req.runId)) post({ t: 'started', runId: req.runId });
      post({ t: 'finished', runId: req.runId, indicators: {},
        result: { status: 'error', error: { program: req.root, path: '', nodeId: '', message: `The run could not start: ${messageOf(e)}` },
          durationMs: 0 } });
    } finally {
      startedRuns.delete(req.runId);
    }
  };

  const testRuns = new Map<string, AbortController>();

  const discoverRequest = async (reqId: string): Promise<void> => {
    try {
      post({ t: 'discoverResult', reqId, resources: deps.discover ? await deps.discover() : SIM_RESOURCES });
    } catch {
      post({ t: 'discoverResult', reqId, resources: SIM_RESOURCES });
    }
  };

  return {
    handle(req: EngineRequest): void {
      switch (req.t) {
        case 'run':
          startRunSafely(req);
          return;
        case 'abort': {
          const st = runs.get(req.runId);
          if (!st) return;
          st.handle.abort();
          // Close sessions, sockets and handles now, so a read blocked in a driver lets go at once.
          void runCleanup(req.runId, st.sessions);
          return;
        }
        case 'pause':
          runs.get(req.runId)?.debug?.pause();
          return;
        case 'resume':
          runs.get(req.runId)?.debug?.resume();
          return;
        case 'step':
          runs.get(req.runId)?.debug?.step(req.kind);
          return;
        case 'setControl': {
          const st = runs.get(req.runId);
          if (st && req.callPath === '') (st.controls[req.program] ??= {})[req.itemId] = req.value;
          return;
        }
        case 'setDebug': {
          const d = runs.get(req.runId)?.debug;
          if (!d) return;
          if (req.highlightMs !== undefined) d.highlightMs = req.highlightMs;
          if (req.breakpoints) d.breakpoints = new Set(req.breakpoints);
          if (req.probes) d.probes = new Set(req.probes);
          return;
        }
        case 'uiProp': {
          runs.get(req.runId)?.uiProps(req.program, req.callPath, req.itemId, req.prop, req.value);
          return;
        }
        case 'uiEvent': {
          // A panel event. A value change also updates the control, so its terminal reads the new value.
          const st = runs.get(req.runId);
          if (!st) return;
          let old = req.old;
          if (req.type === 'valueChange' && req.callPath === '' && req.new !== undefined) {
            const vals = (st.controls[req.program] ??= {});
            if (old === undefined) old = req.itemId in vals ? vals[req.itemId] : st.itemOf(req.program, req.itemId)?.value;
            vals[req.itemId] = req.new;
          }
          st.hub.dispatch({ program: req.program, callPath: req.callPath, itemId: req.itemId, type: req.type,
            ...(old !== undefined ? { old } : {}), ...(req.new !== undefined ? { new: req.new } : {}), ...(req.key !== undefined ? { key: req.key } : {}) });
          return;
        }
        case 'panelActionResult': {
          const st = runs.get(req.runId);
          const a = st?.hostCalls.get(req.reqId);   // exportImage, asked through askHost
          if (!a) return;
          st!.hostCalls.delete(req.reqId);
          if (req.ok) a.resolve(undefined);
          else a.reject(new Error(req.error ?? 'The panel image could not be saved.'));
          return;
        }
        case 'dialogResult': {
          const st = runs.get(req.runId);
          const resolve = st?.dialogs.get(req.reqId);
          if (resolve) {
            st!.dialogs.delete(req.reqId);
            resolve(req.value);
          }
          return;
        }
        case 'printPdfResult':
        case 'cameraResult': {
          const calls = runs.get(req.runId)?.hostCalls;
          const call = calls?.get(req.reqId);
          if (!call) return;
          calls!.delete(req.reqId);
          if (req.t === 'printPdfResult') {
            if (req.ok) call.resolve(undefined);
            else call.reject(new Error(req.error ?? 'Printing to PDF failed.'));
          } else if (req.reply) call.resolve(req.reply);
          else call.reject(new Error(req.error ?? 'The camera did not answer.'));
          return;
        }
        case 'io':
          void ioRequest(req);
          return;
        case 'discover':
          void discoverRequest(req.reqId);
          return;
        case 'packs':
          void packsRequest(req);
          return;
        case 'daqDevices':
          void (deps.daqDevices ?? (async () => []))().catch(() => []).then((devices) => post({ t: 'daqDevicesResult', reqId: req.reqId, devices }));
          return;
        case 'catalogPorts':
          post({ t: 'catalogPortsResult', reqId: req.reqId, result: catalogPorts(registry, req.kind, req.config) });
          return;
        case 'ping':
          post({ t: 'pong', reqId: req.reqId });
          return;
        case 'runTests': {
          // Tests run in this process with its registry (pack nodes included), never on main's loop.
          const ac = new AbortController();
          testRuns.set(req.reqId, ac);
          // The runner's own session pool (abortable, simulated instruments only), as when it ran in main.
          void runTests(req.project, req.docs, { registry, signal: ac.signal,
            ...(req.projectDir ? { projectDir: req.projectDir } : {}), ...(req.only ? { only: req.only } : {}),
            ...(req.timeoutMs ? { timeoutMs: req.timeoutMs } : {}) })
            .then((report) => post({ t: 'runTestsResult', reqId: req.reqId, report }),
              (e: unknown) => post({ t: 'runTestsResult', reqId: req.reqId, error: messageOf(e) }))
            .finally(() => testRuns.delete(req.reqId));
          return;
        }
        case 'abortTests':
          testRuns.get(req.reqId)?.abort();
          return;
      }
    },
  };
}

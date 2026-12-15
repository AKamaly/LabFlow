// Runs from the shell compile, lock the doc, send `run` with every reachable subprogram, unlock on
// `finished`. Also answers the engine's printPdf requests, and forwards the renderer's engine requests.
import { ipcMain } from 'electron';
import type { EngineEvent, EngineRequest } from '../engine/contracts';
import { IPC, RENDERER_ENGINE_REQUESTS, type LfResult, type RendererEngineRequest, type RunStarted, type RunStartOptions } from '../shared/ipc';
import type { ShellContext } from './ipc-handlers';
import type { RunSecrets } from '../engine/contracts';
import type { ProgramDoc } from '../shared/model/types';
import type { TypeGetter } from '../shared/model/typedef';
import { collectRunDocs, compileSummary, runTypes } from './run-docs';
import { runContext } from './run-context';
import { handlesPanelClose } from '../engine/ui-events/hub';

/** The slice of EngineHost the run host uses, so it tests with a fake. */
export interface EngineLike {
  request(req: EngineRequest): void;
  on(cb: (e: EngineEvent) => void): () => void;
  /** Kills the engine and fails its runs (EngineHost.kill): the last resort for a run that ignores Abort. */
  kill?(message?: string): void;
}

export interface RunHostDeps {
  printToPdf(html: string, absPath: string): Promise<void>;
  /** Run ids are unique per app session. */
  newRunId?: () => string;
  /** DB aliases and bridge tokens for a run, from the Keychain (run-secrets.ts). */
  secrets?: (docs: Record<string, ProgramDoc>) => RunSecrets;
  /** Reads typedefs. Default: a fresh disk loader per run. */
  typeLoader?: () => TypeGetter;
  /** Every run started here (I19). */
  onRunStarted?: (run: { runId: string; docId: string; root: string }) => void;
}

const ok = <T>(value: T): LfResult<T> => ({ ok: true, value });
const fail = (error: string): LfResult<never> => ({ ok: false, error });

export interface RunHost {
  start(docId: string, controls: Record<string, unknown>, opts?: RunStartOptions): LfResult<RunStarted>;
  send(req: RendererEngineRequest): LfResult<void>;
  /** Doc ids with a run in progress. */
  running(): string[];
  /**
   * Runs whose event structure handles the panel's close. Closing the window sends them `panelClose`
   * instead of closing; the program decides when to stop.
   */
  panelCloseRuns(): { runId: string; root: string }[];
  /** The run ids of one doc's runs. */
  runsOf(docId: string): string[];
  /**
   * Aborts these runs and waits for each to finish, so its cleanup and safe-state paths run. A run
   * still going after `timeoutMs` is forced: the engine is killed. Resolves once every run has ended.
   */
  stopRuns(runIds: string[], timeoutMs?: number): Promise<void>;
  /** True once for a path the engine asked Save Image to write (panelAction exportImage). */
  takeImagePath(path: string): boolean;
}

/** How long close and quit wait for an aborted run to finish its cleanup before the engine is killed. */
export const ABORT_WAIT_MS = 3000;

export function createRunHost(shell: Pick<ShellContext, 'store' | 'registry' | 'keyOf' | 'resolver' | 'project'>, engine: EngineLike,
  deps: RunHostDeps): RunHost {
  let seq = 0;
  const newRunId = deps.newRunId ?? (() => `run${Date.now().toString(36)}-${++seq}`);
  const active = new Map<string, string>();   // runId -> docId
  const roots = new Map<string, string>();    // runId -> root key
  const closeHandled = new Set<string>();     // runIds whose event structure handles panelClose
  const finishWaiters = new Map<string, Set<() => void>>();
  let imagePaths: { runId: string; path: string }[] = [];   // paths the engine asked Save Image to write

  engine.on((e) => {
    if (e.t === 'started' && handlesPanelClose(e.registered)) closeHandled.add(e.runId);
    if (e.t === 'panelAction' && e.action === 'exportImage' && e.reqId && typeof e.path === 'string') {
      imagePaths.push({ runId: e.runId, path: e.path });
    }
    if (e.t === 'finished') {
      imagePaths = imagePaths.filter((x) => x.runId !== e.runId);
      for (const w of finishWaiters.get(e.runId) ?? []) w();
      finishWaiters.delete(e.runId);
      const docId = active.get(e.runId);
      active.delete(e.runId);
      roots.delete(e.runId);
      closeHandled.delete(e.runId);
      if (docId && ![...active.values()].includes(docId)) {
        try {
          shell.store.setLocked(docId, false);
        } catch { /* closed meanwhile */ }
      }
    }
    if (e.t === 'printPdf') {
      void deps.printToPdf(e.html, e.path).then(
        () => engine.request({ t: 'printPdfResult', runId: e.runId, reqId: e.reqId, ok: true }),
        (err: unknown) => engine.request({ t: 'printPdfResult', runId: e.runId, reqId: e.reqId, ok: false,
          error: err instanceof Error ? err.message : String(err) }),
      );
    }
  });

  return {
    start(docId, controls, opts = {}) {
      const debug = opts.debug;
      try {
        shell.store.get(docId);
      } catch {
        return fail('This program is not open.');
      }
      if ([...active.values()].includes(docId)) return fail('This program is already running.');
      const root = shell.keyOf(docId);
      const resolve = shell.resolver();
      // Shell integration 2: the compile records what it read (classes, poly, shared values) for the request.
      const ctx = runContext(resolve, shell.registry, shell.project());
      const getType = deps.typeLoader ? deps.typeLoader() : ctx.options.getType;
      const summary = compileSummary(root, ctx.getDoc, shell.registry, { ...ctx.options, getType });
      if (!summary.ok) return fail(`The program has ${summary.errors.length} error${summary.errors.length === 1 ? '' : 's'}. ${summary.errors[0].message}`);
      const docs = { ...ctx.docs(), ...collectRunDocs(root, resolve) };
      const globals = ctx.globals();
      const libraries = ctx.libraries();
      const aliases = Object.fromEntries((shell.project()?.doc.instruments ?? []).map((i) => [i.alias, i.resource]));
      const runId = opts.runId && /^[\w:.-]{1,64}$/.test(opts.runId) && !active.has(opts.runId) ? opts.runId : newRunId();
      const types = runTypes(docs, getType);
      const secrets = deps.secrets?.(docs) ?? {};
      shell.store.setLocked(docId, true);
      active.set(runId, docId);
      roots.set(runId, root);
      engine.request({ t: 'run', runId, root, docs, controls: { [root]: { ...controls } }, aliases, ...(debug ? { debug } : {}),
        ...(Object.keys(types).length ? { types } : {}), ...(Object.keys(secrets).length ? { secrets } : {}),
        ...(Object.keys(globals).length ? { globals } : {}), ...(Object.keys(libraries).length ? { libraries } : {}),
        ...(typeof opts.seed === 'number' && Number.isFinite(opts.seed) ? { seed: opts.seed } : {}) });
      deps.onRunStarted?.({ runId, docId, root });
      return ok({ runId, root });
    },
    send(req) {
      if (!req || !(RENDERER_ENGINE_REQUESTS as readonly string[]).includes(req.t)) return fail('That engine request is not allowed.');
      engine.request(req);
      return ok(undefined);
    },
    running: () => [...new Set(active.values())],
    runsOf: (docId) => [...active].filter(([, d]) => d === docId).map(([runId]) => runId),
    async stopRuns(runIds, timeoutMs = ABORT_WAIT_MS) {
      const live = runIds.filter((id) => active.has(id));
      if (!live.length) return;
      const ended = Promise.all(live.map((id) => new Promise<void>((resolve) => {
        const set = finishWaiters.get(id) ?? new Set<() => void>();
        set.add(resolve);
        finishWaiters.set(id, set);
      })));
      for (const runId of live) engine.request({ t: 'abort', runId });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = await Promise.race([ended.then(() => false), new Promise<boolean>((r) => { timer = setTimeout(() => r(true), timeoutMs); })]);
      clearTimeout(timer);
      if (!timedOut) return;
      engine.kill?.();
      // Without a kill (tests, a fake engine) the runs are released here, so close and quit never hang.
      for (const id of live) {
        if (!active.has(id)) continue;
        const docId = active.get(id)!;
        active.delete(id);
        roots.delete(id);
        closeHandled.delete(id);
        for (const w of finishWaiters.get(id) ?? []) w();
        finishWaiters.delete(id);
        if (![...active.values()].includes(docId)) {
          try {
            shell.store.setLocked(docId, false);
          } catch { /* closed meanwhile */ }
        }
      }
    },
    takeImagePath(path) {
      const i = imagePaths.findIndex((x) => x.path === path);
      if (i < 0) return false;
      imagePaths.splice(i, 1);
      return true;
    },
    panelCloseRuns: () => [...closeHandled].filter((id) => active.has(id)).map((runId) => ({ runId, root: roots.get(runId)! })),
  };
}

/** IPC for runs. */
export function registerRunIpc(host: RunHost): void {
  ipcMain.handle(IPC.runStart, (_e, docId: string, controls: Record<string, unknown>, opts?: RunStartOptions) =>
    host.start(docId, controls ?? {}, opts ?? {}));
  ipcMain.handle(IPC.engineSend, (_e, req: RendererEngineRequest) => host.send(req));
}

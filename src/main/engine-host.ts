// EngineHost: runs the dataflow engine in an Electron utility process, so Abort is always one message away and
// a crash in the engine never takes the app down. It restarts the engine when it exits, with a growing delay; after
// repeated failures it starts the engine with user and project packs off, then gives up with a plain message. A hung
// engine (no answer to a ping) is killed and restarted. Nothing restarts after stop().
import { join } from 'node:path';
import * as electron from 'electron';
import type { WebContents } from 'electron';
import type { EngineEvent, EngineRequest, RunResult } from '../engine/contracts';
import { CONNECT_PORT } from '../engine/protocol';
import { t } from '../shared/i18n';
import { engineHeapMb, forkEngineProcess } from './engine-process';

/** The renderer receives its engine MessagePort on this channel (window 'message' event in the preload). */
export const ENGINE_PORT_CHANNEL = 'lf:engine-port';
/** Events main makes up itself (a crash ending a run) reach the renderer on this channel, not the port. */
export const ENGINE_EVENT_CHANNEL = 'lf:engine-event';
export const ENGINE_CRASH_MESSAGE = 'The run engine stopped unexpectedly. Run again.';
export const ENGINE_HUNG_MESSAGE = 'The run engine stopped responding, so LabFlow restarted it. Run again.';
export const ENGINE_FORCED_MESSAGE = 'The run did not stop when asked, so LabFlow stopped the run engine.';
export const ENGINE_STOPPED_MESSAGE = 'LabFlow is quitting, so the run did not start.';
export const ENGINE_SAFE_MODE_MESSAGE =
  'The run engine stopped 3 times in a row, so LabFlow started it without your packs and the project\'s packs. A pack is the likely cause: check Tools > Packs, then turn the packs back on.';
export const ENGINE_BROKEN_MESSAGE =
  'The run engine keeps stopping, even without packs. Runs are off until you quit and open LabFlow again.';

/** Why an engine process ended, when the fork wrapper could tell (engine-process.ts). */
export interface EngineExitInfo { oom?: boolean }

export interface EngineChild {
  postMessage(message: unknown, transfer?: unknown[]): void;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'exit', listener: (code: number, info?: EngineExitInfo) => void): unknown;
  kill(): boolean;
}

/** The message for a run that ran the engine out of memory. */
export const engineOomMessage = (): string => t('engine.outOfMemory');
/** The message for a run that ignored Stop, so the engine was restarted to end it. */
export const engineStopForcedMessage = (): string => t('engine.stopForced');
/** The message for another run that ended because the engine was restarted to stop a stuck one. */
export const engineStopForcedOtherMessage = (): string => t('engine.stopForcedOther');

export interface EngineHostOptions {
  /**
   * Starts the engine process. Default: utilityProcess.fork of out/main/host-entry.js with a capped heap and its
   * output in the log (engine-process.ts).
   */
  fork?: () => EngineChild;
  /** Restart delay after a failure: base * 2^(failures - 1), at most max. Default 250 ms and 8 s. */
  backoff?: { baseMs?: number; maxMs?: number };
  /**
   * Crash-loop breaker: `max` failures in a row (an engine that lived less than `stableMs`) trip it. The first trip
   * restarts without user and project packs; a second trip stops restarting. Default 3 and 60 s.
   */
  breaker?: { max?: number; stableMs?: number };
  /** Called with ENGINE_SAFE_MODE_MESSAGE or ENGINE_BROKEN_MESSAGE when the breaker trips. */
  onCrashLoop?: (message: string) => void;
  /**
   * Stop escalation. A run still going `graceMs` after its abort gets a ping: no pong within `pingMs` means a node
   * blocks the engine's event loop (a long synchronous loop), so the engine is killed and restarted at once. A pong
   * means it is still cleaning up (closing instruments), so it gets until `maxMs` after the abort. Default 2000,
   * 750 and 10000 ms.
   */
  abort?: { graceMs?: number; pingMs?: number; maxMs?: number };
  /** Diagnostics (log.ts): a line for each unexpected exit, out-of-memory death, breaker trip and forced stop. */
  log?: (level: 'info' | 'warn' | 'error', message: string) => void;
  now?: () => number;
}

type RunReq = Extract<EngineRequest, { t: 'run' }>;
type RunOutcome = { result: RunResult; indicators: Record<string, Record<string, unknown>> };

export class EngineHost {
  private child: EngineChild | null = null;
  private listeners = new Set<(e: EngineEvent) => void>();
  private active = new Map<string, { root: string; startedAt: number; waiters: ((o: RunOutcome) => void)[] }>();
  private renderers = new Set<WebContents>();
  private stopped = false;
  private startListeners = new Set<() => void>();
  private readonly fork: () => EngineChild;
  private readonly opts: EngineHostOptions;
  private readonly now: () => number;
  /** Failures in a row; reset when an engine lives at least breaker.stableMs. */
  private failures = 0;
  private startedAt = 0;
  private safe = false;
  private broken = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  /** Requests that arrived while a restart was waiting out its delay. */
  private queued: EngineRequest[] = [];
  private pingSeq = 0;
  private idleWaiters = new Set<() => void>();
  /** Runs that were asked to abort and have not ended yet: their escalation timer. */
  private aborting = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(opts: EngineHostOptions = {}) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
    this.fork = opts.fork ?? (() => forkEngineProcess({
      fork: (o) => electron.utilityProcess.fork(join(__dirname, 'host-entry.js'), [], o),
      heapMb: engineHeapMb(),
      echo: true,
    }));
  }

  /** utilityProcess.fork(host-entry); restarts on exit. */
  start(): void {
    this.stopped = false;
    this.spawn();
  }

  private spawn(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const child = this.fork();
    this.child = child;
    this.startedAt = this.now();
    child.on('message', (m) => this.dispatch(m as EngineEvent));
    child.on('exit', (code, info) => {
      if (this.child !== child) return;
      this.child = null;
      if (info?.oom) {
        // The program ran the engine out of memory: say so, and restart at once. Not a crash-loop strike (a pack
        // did not cause it, the program's data did).
        this.opts.log?.('error', 'Run engine ran out of memory; restarting it.');
        this.failActiveRuns(engineOomMessage());
        if (!this.stopped && !this.broken) this.spawn();
        return;
      }
      this.opts.log?.('error', `Run engine exited unexpectedly (code ${code}).`);
      this.failed(ENGINE_CRASH_MESSAGE);
    });
    for (const wc of this.renderers) this.sendPort(wc);
    for (const cb of this.startListeners) cb();
    const q = this.queued;
    this.queued = [];
    for (const r of q) child.postMessage(r);
  }

  /** An engine that exited or hung: fail its runs, then restart after the backoff, or trip the breaker. */
  private failed(message: string): void {
    this.failActiveRuns(message);
    if (this.stopped) return;
    const max = this.opts.breaker?.max ?? 3;
    const stableMs = this.opts.breaker?.stableMs ?? 60_000;
    if (this.now() - this.startedAt >= stableMs) this.failures = 0;
    this.failures += 1;
    if (this.failures >= max) {
      this.failures = 0;
      this.opts.log?.('error', this.safe ? 'Run engine crash loop without packs: runs are off.' : 'Run engine crash loop: restarting without user and project packs.');
      if (this.safe) {
        this.broken = true;
        this.failQueued(ENGINE_BROKEN_MESSAGE);
        this.opts.onCrashLoop?.(ENGINE_BROKEN_MESSAGE);
        return;
      }
      this.safe = true;
      this.opts.onCrashLoop?.(ENGINE_SAFE_MODE_MESSAGE);
    }
    const base = this.opts.backoff?.baseMs ?? 250;
    const cap = this.opts.backoff?.maxMs ?? 8000;
    const delay = Math.min(cap, base * 2 ** Math.max(0, this.failures - 1));
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.stopped && !this.broken && !this.child) this.spawn();
    }, delay);
  }

  /** Called after every start, including restarts (the new process has only the core pack until told). */
  onStart(cb: () => void): () => void {
    this.startListeners.add(cb);
    return () => this.startListeners.delete(cb);
  }

  /** True while a run is in progress. */
  busy(): boolean {
    return this.active.size > 0;
  }

  /** True after the crash-loop breaker tripped once: user and project packs stay off until restart(). */
  safeMode(): boolean {
    return this.safe;
  }

  /**
   * Starts a fresh engine process (I17: after a pack install, so no stale pack module stays in the ESM cache).
   * Refuses while a run is going. Also clears the crash-loop breaker: the user changed the packs.
   */
  restart(): void {
    if (this.busy()) throw new Error('Stop the running program first.');
    this.safe = false;
    this.broken = false;
    this.failures = 0;
    const c = this.child;
    this.child = null;
    c?.kill();
    if (!this.stopped) this.spawn();
  }

  /**
   * Kills the engine now and fails every active run with `message`, then starts a fresh one. For a run that did not
   * stop when asked (close and quit), so the user is never stuck behind it. Not counted as a crash.
   */
  kill(message = ENGINE_FORCED_MESSAGE): void {
    const c = this.child;
    this.child = null;
    c?.kill();
    this.failActiveRuns(message);
    if (!this.stopped && !this.broken) this.spawn();
  }

  /** Stops the engine for good (app quit). Later requests are dropped; a run request fails at once. */
  stop(): void {
    this.stopped = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    for (const timer of this.aborting.values()) clearTimeout(timer);
    this.aborting.clear();
    this.failQueued(ENGINE_STOPPED_MESSAGE);
    const c = this.child;
    this.child = null;
    c?.kill();
  }

  /**
   * Quit: aborts every active run so its cleanup and safe-state paths run, waits for them to finish (at most
   * `timeoutMs`), then stops the engine.
   */
  async shutdown(timeoutMs = 3000): Promise<void> {
    const ids = [...this.active.keys()];
    if (this.child && ids.length) {
      for (const runId of ids) this.child.postMessage({ t: 'abort', runId } satisfies EngineRequest);
      await this.waitIdle(timeoutMs);
    }
    this.stop();
  }

  /** Resolves true when no run is active, false after `timeoutMs`. */
  waitIdle(timeoutMs: number): Promise<boolean> {
    if (!this.busy()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (v: boolean) => {
        clearTimeout(timer);
        this.idleWaiters.delete(onIdle);
        resolve(v);
      };
      const onIdle = () => done(true);
      const timer = setTimeout(() => done(false), timeoutMs);
      this.idleWaiters.add(onIdle);
    });
  }

  /**
   * Watchdog: pings the engine. No pong within `timeoutMs` means its event loop is stuck (a pack that loops, a node
   * that never returns), so the engine is killed and restarted. Resolves whether it answered.
   */
  async checkResponsive(timeoutMs = 3000): Promise<boolean> {
    const child = this.child;
    if (!child) return false;
    const alive = await this.ping(child, timeoutMs);
    if (!alive && this.child === child) {
      this.child = null;
      child.kill();
      this.failed(ENGINE_HUNG_MESSAGE);
    }
    return alive;
  }

  /** Resolves true when `child` answers a ping within `timeoutMs`. Kills nothing. */
  private ping(child: EngineChild, timeoutMs: number): Promise<boolean> {
    const reqId = `ping-${++this.pingSeq}`;
    return new Promise((resolve) => {
      const off = this.on((e) => {
        if (e.t !== 'pong' || e.reqId !== reqId) return;
        clearTimeout(timer);
        off();
        resolve(true);
      });
      const timer = setTimeout(() => {
        off();
        resolve(false);
      }, timeoutMs);
      child.postMessage({ t: 'ping', reqId } satisfies EngineRequest);
    });
  }

  /**
   * Stop that always stops. The engine checks Abort between nodes, so one long synchronous node (a huge
   * loop inside a node, a runaway pattern match) never reads it. After the grace period a run that is still going
   * is ended by restarting the engine; the UI sees it as aborted, with a message that says why.
   */
  private escalateAbort(runId: string): void {
    if (!this.active.has(runId) || this.aborting.has(runId)) return;
    const graceMs = this.opts.abort?.graceMs ?? 2000;
    const pingMs = this.opts.abort?.pingMs ?? 750;
    const maxMs = Math.max(graceMs + pingMs, this.opts.abort?.maxMs ?? 10_000);
    const askedAt = this.now();
    this.aborting.set(runId, setTimeout(() => {
      const child = this.child;
      if (!this.active.has(runId) || !child) {
        this.aborting.delete(runId);
        return;
      }
      void this.ping(child, pingMs).then((alive) => {
        if (!this.active.has(runId) || !this.aborting.has(runId)) return;
        if (!alive) {
          this.forceAbort(runId, 'it did not answer');
          return;
        }
        // Still answering: its cleanup (closing sessions, safe states) is running. Give it until maxMs.
        const left = Math.max(0, maxMs - (this.now() - askedAt));
        this.aborting.set(runId, setTimeout(() => {
          if (this.active.has(runId)) this.forceAbort(runId, `its cleanup took longer than ${maxMs} ms`);
          else this.aborting.delete(runId);
        }, left));
      });
    }, graceMs));
  }

  /** Kills the engine to end `runId` (reported as aborted); other runs in it end with an error that says why. */
  private forceAbort(runId: string, why: string): void {
    this.opts.log?.('warn', `Run ${runId} did not stop when asked (${why}), so the run engine was restarted.`);
    const c = this.child;
    this.child = null;
    c?.kill();
    for (const [id, a] of [...this.active]) {
      if (id === runId) this.failRun(id, a.root, engineStopForcedMessage(), a.startedAt, 'aborted');
      else this.failRun(id, a.root, engineStopForcedOtherMessage(), a.startedAt);
    }
    if (!this.stopped && !this.broken && !this.child) this.spawn();
  }

  request(req: EngineRequest): void {
    if (this.stopped || this.broken) {
      if (req.t === 'run') this.failRun(req.runId, req.root, this.broken ? ENGINE_BROKEN_MESSAGE : ENGINE_STOPPED_MESSAGE);
      return;
    }
    if (req.t === 'run' && !this.active.has(req.runId)) {
      this.active.set(req.runId, { root: req.root, startedAt: Date.now(), waiters: [] });
    }
    if (!this.child) {
      // Waiting out a restart delay: the request goes to the next engine.
      if (this.restartTimer) {
        this.queued.push(req);
        return;
      }
      this.spawn();
    }
    this.child!.postMessage(req);
    if (req.t === 'abort') this.escalateAbort(req.runId);
  }

  /** Transfers a MessagePort: engine events go straight to the renderer. Survives engine restarts. */
  connectRenderer(wc: WebContents): void {
    if (this.renderers.has(wc)) {
      // A reload: the old port died with the old page, so send a fresh one.
      if (this.child) this.sendPort(wc);
      return;
    }
    this.renderers.add(wc);
    wc.once('destroyed', () => this.renderers.delete(wc));
    if (this.child) this.sendPort(wc);
  }

  /** Main also listens (run status). Returns an unsubscribe function. */
  on(cb: (e: EngineEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  run(req: RunReq): Promise<RunOutcome> {
    return new Promise((resolve) => {
      this.active.set(req.runId, { root: req.root, startedAt: Date.now(), waiters: [resolve] });
      this.request(req);
    });
  }

  private sendPort(wc: WebContents): void {
    if (wc.isDestroyed() || !this.child) return;
    const { port1, port2 } = new electron.MessageChannelMain();
    this.child.postMessage({ t: CONNECT_PORT }, [port1]);
    wc.postMessage(ENGINE_PORT_CHANNEL, null, [port2]);
  }

  private dispatch(e: EngineEvent): void {
    for (const cb of [...this.listeners]) cb(e);
    if (e.t === 'finished') {
      const a = this.active.get(e.runId);
      this.active.delete(e.runId);
      const timer = this.aborting.get(e.runId);
      if (timer) clearTimeout(timer);
      this.aborting.delete(e.runId);
      for (const w of a?.waiters ?? []) w({ result: e.result, indicators: e.indicators });
      if (!this.busy()) for (const w of [...this.idleWaiters]) w();
    }
  }

  /** Ends one run main knows about with an error main made up (it never reached a live engine). */
  private failRun(runId: string, root: string, message: string, startedAt = Date.now(), status: 'error' | 'aborted' = 'error'): void {
    if (!this.active.has(runId)) this.active.set(runId, { root, startedAt, waiters: [] });
    const e: EngineEvent = {
      t: 'finished', runId, indicators: {},
      result: { status, error: { program: root, path: '', nodeId: '', message }, durationMs: Date.now() - startedAt },
    };
    for (const wc of this.renderers) if (!wc.isDestroyed()) wc.send(ENGINE_EVENT_CHANNEL, e);
    this.dispatch(e);
  }

  private failActiveRuns(message: string): void {
    for (const [runId, a] of [...this.active]) this.failRun(runId, a.root, message, a.startedAt);
  }

  /** Queued runs fail; everything else queued is dropped (askEngine callers time out). */
  private failQueued(message: string): void {
    const q = this.queued;
    this.queued = [];
    for (const r of q) if (r.t === 'run' && this.active.has(r.runId)) this.failRun(r.runId, r.root, message);
  }
}

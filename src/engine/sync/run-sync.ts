// Run-scoped queues, notifiers, semaphores and user events. Wires carry an opaque id string; the objects live
// here, keyed by run id, and every one is released when the run ends.
//
// Cleanup: the scheduler aborts the run's signal when a run ends for any reason, so the first object a run
// creates hooks that signal and releaseRunSync(runId) runs then. The engine host may also call
// releaseRunSync(runId) itself at run end (run-env.ts does, next to closeRunHandles); calling it twice
// is harmless.
import { typeEquals, typeLabel, type DataType } from '../../shared/types/datatype';
import type { Clock } from '../clock';
import { Cond, waitUntil } from './wait';

/** Error codes on errOut. */
export const SYNC_RELEASED = 5301;   // the object was released while this node waited for it
export const SYNC_INVALID = 5302;    // the reference is not valid (never created, released, or from another run)
export const SYNC_BAD_INPUT = 5303;  // a bad size, or a name already used with another element type

export class SyncError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
    this.name = 'SyncError';
  }
}

export type SyncKind = 'queue' | 'notifier' | 'semaphore' | 'userEvent';
const NOUN: Record<SyncKind, string> = { queue: 'queue', notifier: 'notifier', semaphore: 'semaphore', userEvent: 'user event' };

interface Base { id: string; kind: SyncKind; name: string; of: DataType | null; released: boolean; refs: number; cond: Cond }
export interface QueueObj extends Base { kind: 'queue'; max: number; items: unknown[] }
export interface NotifierObj extends Base { kind: 'notifier'; seq: number; latest: unknown }
export interface SemaphoreObj extends Base { kind: 'semaphore'; size: number; held: number }
export interface UserEventObj extends Base { kind: 'userEvent'; subs: Set<{ reg: EventRegistration; slot: number }> }
type SyncObj = QueueObj | NotifierObj | SemaphoreObj | UserEventObj;

/** One delivered event for an event structure. */
export interface QueuedEvent { slot: number; source: string; type: string; data: unknown;
  /** Panel events: the frame that handles it (slot is -1), and the event's old/new value and key. */
  frame?: number; old?: unknown; new?: unknown; key?: string }

/**
 * The event queue of one event structure instance (one per call path). Events queue in arrival order and
 * survive between executions of the structure, so nothing is lost while a frame runs.
 */
export class EventRegistration {
  readonly queue: QueuedEvent[] = [];
  readonly cond = new Cond();
  /** Per dynamic slot: the registration id shown as the event's source. */
  readonly sources: string[] = [];
  private bound: (UserEventObj | null)[] = [];

  constructor(private sync: RunSync) {}

  /** Points dynamic slot `slot` at a user event id; an unknown, empty or released id never fires. */
  bindUserEvent(slot: number, id: unknown, source: string): void {
    this.sources[slot] = source;
    const cur = this.bound[slot] ?? null;
    const next = typeof id === 'string' ? this.sync.find('userEvent', id) : null;
    if (cur === next) return;
    if (cur) for (const s of cur.subs) if (s.reg === this && s.slot === slot) cur.subs.delete(s);
    this.bound[slot] = next;
    if (next) next.subs.add({ reg: this, slot });
  }

  push(e: QueuedEvent): void {
    this.queue.push(e);
    this.cond.notifyAll();
  }

  /** The next event, or null when `timeoutMs` (>= 0) passes with none. */
  async next(timeoutMs: number, signal: AbortSignal, clock: Clock): Promise<QueuedEvent | null> {
    const r = await waitUntil(this.cond, () => (this.queue.length ? { v: this.queue.shift()! } : null), timeoutMs, signal, clock);
    return r ? r.v : null;
  }
}

let counter = 0;

/** The sync objects of one run. */
export class RunSync {
  private objs = new Map<string, SyncObj>();
  private named = new Map<string, string>();   // `${kind}\0${name}` -> id
  private regs = new Map<string, EventRegistration>();
  closed = false;

  constructor(readonly runId: string) {}

  /** Creates an object, or returns the live one with that name (counting one more holder). */
  obtain<K extends SyncKind>(kind: K, name: string, of: DataType | null, init: () => Omit<Extract<SyncObj, { kind: K }>, keyof Base>):
    { obj: Extract<SyncObj, { kind: K }>; created: boolean } {
    if (this.closed) throw new SyncError(SYNC_INVALID, 'The run has ended.');
    const key = `${kind}\0${name}`;
    if (name) {
      const id = this.named.get(key);
      const hit = id ? this.objs.get(id) : undefined;
      if (hit && !hit.released) {
        if (of && hit.of && !typeEquals(of, hit.of)) {
          throw new SyncError(SYNC_BAD_INPUT, `A ${NOUN[kind]} named "${name}" already holds ${typeLabel(hit.of)}, not ${typeLabel(of)}.`);
        }
        hit.refs++;
        return { obj: hit as Extract<SyncObj, { kind: K }>, created: false };
      }
    }
    const obj = { id: `${kind}:${++counter}`, kind, name, of, released: false, refs: 1, cond: new Cond(), ...init() } as Extract<SyncObj, { kind: K }>;
    this.objs.set(obj.id, obj);
    if (name) this.named.set(key, obj.id);
    return { obj, created: true };
  }

  /** The live object for an id, or null. */
  find<K extends SyncKind>(kind: K, id: unknown): Extract<SyncObj, { kind: K }> | null {
    const o = typeof id === 'string' ? this.objs.get(id) : undefined;
    return o && o.kind === kind && !o.released ? (o as Extract<SyncObj, { kind: K }>) : null;
  }

  /** Like find, but throws error 5302 with a plain message. */
  get<K extends SyncKind>(kind: K, id: unknown): Extract<SyncObj, { kind: K }> {
    const o = this.find(kind, id);
    if (!o) {
      throw new SyncError(SYNC_INVALID, `This ${NOUN[kind]} reference is not valid. Wire it from a New ${titleNoun(kind)} node, `
        + 'and do not use it after it is closed.');
    }
    return o;
  }

  /** Releases one holder; destroys the object when none are left or `force`. Returns true when destroyed. */
  release(obj: SyncObj, force: boolean): boolean {
    obj.refs--;
    if (obj.refs > 0 && !force) return false;
    this.destroy(obj);
    return true;
  }

  /** Marks the object released, wakes every waiter (they fail with 5301) and forgets it. */
  destroy(obj: SyncObj): void {
    if (obj.released) return;
    obj.released = true;
    this.objs.delete(obj.id);
    if (obj.name && this.named.get(`${obj.kind}\0${obj.name}`) === obj.id) this.named.delete(`${obj.kind}\0${obj.name}`);
    if (obj.kind === 'userEvent') obj.subs.clear();
    obj.cond.notifyAll();
  }

  /** The event queue for one event structure instance, created on first use. */
  registration(key: string): EventRegistration {
    let r = this.regs.get(key);
    if (!r) this.regs.set(key, (r = new EventRegistration(this)));
    return r;
  }

  /** Releases everything (run end). */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const o of [...this.objs.values()]) this.destroy(o);
    for (const r of this.regs.values()) r.cond.notifyAll();
    this.regs.clear();
  }

  /** Live objects (tests and diagnostics). */
  count(): number {
    return this.objs.size;
  }
}

function titleNoun(kind: SyncKind): string {
  return kind === 'userEvent' ? 'User Event' : NOUN[kind][0].toUpperCase() + NOUN[kind].slice(1);
}

export function releasedMessage(kind: SyncKind): string {
  return `The ${NOUN[kind]} was released`;
}

/** Throws 5301 when the object was released while a node waited on it. */
export function checkLive(obj: SyncObj): void {
  if (obj.released) throw new SyncError(SYNC_RELEASED, releasedMessage(obj.kind));
}

// ---- Per-run table ------------------------------------------------------------------------------

const runs = new Map<string, RunSync>();

/**
 * The run's sync objects. The first call for a run hooks the run's own abort signal for cleanup at run end (not an
 * async job's, which would release the whole run's objects when that job is stopped).
 */
export function syncFor(ctx: { runId: string; signal: AbortSignal; runSignal?: AbortSignal }): RunSync {
  const runSignal = ctx.runSignal ?? ctx.signal;
  let s = runs.get(ctx.runId);
  if (s && s.closed) {
    runs.delete(ctx.runId);
    s = undefined;
  }
  if (!s) {
    const created = new RunSync(ctx.runId);
    s = created;
    runs.set(ctx.runId, created);
    if (runSignal.aborted) queueMicrotask(() => releaseRunSync(ctx.runId, created));
    else runSignal.addEventListener('abort', () => releaseRunSync(ctx.runId, created), { once: true });
  }
  return s;
}

/** Releases every queue, notifier, semaphore and user event of a run. Safe to call more than once. */
export function releaseRunSync(runId: string, only?: RunSync): void {
  const s = runs.get(runId);
  if (!s || (only && s !== only)) {
    only?.close();
    return;
  }
  runs.delete(runId);
  s.close();
}

/** Number of runs that still hold sync objects (tests). */
export function liveSyncRuns(): number {
  return runs.size;
}

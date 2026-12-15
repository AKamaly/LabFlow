// Queues, notifiers, semaphores and user events: run-scoped references for passing data and timing between
// parallel loops and subprograms. Every wait is abort-aware and uses the run clock.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import type { DataType, ErrorValue } from '../../shared/types/datatype';
import { slot } from '../control/state';
import type { NodeContext, NodeDef, NodeRegistry, PortDef, PortType } from '../registry';
import { checkLive, SYNC_BAD_INPUT, syncFor, SyncError, type SyncKind } from '../sync/run-sync';
import { waitUntil } from '../sync/wait';
import { ERR_IN, ERR_OUT, guarded, isAbort, messageOf, mkErr, NodeError, noErr } from './errflow';

const ANY: PortType = { any: true };
const I32: DataType = { k: 'i32' };
const BOOL: DataType = { k: 'bool' };
const STR: DataType = { k: 'string' };
const typeCfg = z.object({ type: dataTypeSchema.default({ k: 'f64' }) });
type TypeCfg = z.infer<typeof typeCfg>;

const NAME: PortDef = { id: 'name', label: 'name', type: STR, default: '' };
const TIMEOUT: PortDef = { id: 'timeoutMs', label: 'timeout (ms)', type: I32, default: -1 };
const TIMED_OUT: PortDef = { id: 'timedOut', label: 'timed out', type: BOOL };
/** Close nodes run even when an error comes in, so a reference is always given back. */
const ERROR_ANYWAY: PortDef = { id: 'error', label: 'error in', type: { k: 'error' }, optional: true, default: noErr() };

const ref = (id: string, label: string): PortDef => ({ id, label, type: ANY });
const refOut = (id: string, from: string, label: string): PortDef => ({ id, label, type: { sameAs: from } });

/** Runs `body` with errIn flow; SyncErrors keep their own code and message. */
function flow(i: Record<string, unknown>, ctx: NodeContext, pass: Record<string, unknown>,
  body: () => Promise<Record<string, unknown>> | Record<string, unknown>): Promise<Record<string, unknown>> {
  return guarded(i, ctx.signal, SYNC_BAD_INPUT, pass, async () => {
    try {
      return await body();
    } catch (e) {
      if (e instanceof SyncError) throw new NodeError(e.code, e.message);
      throw e;
    }
  });
}

/** For close nodes: always runs; an incoming error wins over this node's own. */
async function closeFlow(i: Record<string, unknown>, ctx: NodeContext, body: () => Record<string, unknown>): Promise<Record<string, unknown>> {
  const incoming = i.error as ErrorValue | undefined;
  let out: Record<string, unknown>;
  try {
    out = { errOut: noErr(), ...body() };
  } catch (e) {
    if (isAbort(e, ctx.signal)) throw e;
    out = { errOut: e instanceof SyncError ? mkErr(e.code, e.message) : mkErr(SYNC_BAD_INPUT, messageOf(e)) };
  }
  if (incoming?.status) out.errOut = incoming;
  return out;
}

const timeoutOf = (v: unknown): number => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? n : -1;
};

function def<C = Record<string, unknown>>(d: Omit<NodeDef<C>, 'category' | 'effects'>): NodeDef<C> {
  return { category: 'Program', effects: 'io', ...d };
}

// ---- Queues --------------------------------------------------------------------------------------

const Q_IN = ref('queue', 'queue');
const Q_OUT = refOut('queueOut', 'queue', 'queue out');
const Q_ELEMENT: PortType = { payloadOf: 'queue' };

const qCreate = def<TypeCfg>({
  kind: 'q.create', title: 'New Queue', aliases: ['queue', 'fifo', 'message queue', 'producer consumer', 'buffer'], glyph: 'Q+',
  inputs: [NAME, { id: 'max', label: 'max size', type: I32, default: -1 }, ERR_IN],
  outputs: (c) => [{ id: 'queue', label: 'queue', type: { k: 'queue', of: c.type } }, { id: 'created', label: 'created new', type: BOOL }, ERR_OUT],
  config: typeCfg,
  doc: 'Makes a first-in, first-out queue that carries values of the element type set on the node. Wire the queue to loops or subprograms that add and take values. With a name, every New Queue in the same run that uses that name gets the same queue, so subprograms can share it without a wire; created new tells you whether this call made it. Max size limits how many values it holds (-1 for no limit); adding to a full queue waits for room. The queue is closed when the run ends.',
  evaluate: (i, ctx, c) => flow(i, ctx, {}, () => {
    const max = timeoutOf(i.max);
    const { obj, created } = syncFor(ctx).obtain('queue', String(i.name ?? ''), c.type, () => ({ max: max > 0 ? max : -1, items: [] }));
    return { queue: obj.id, created };
  }),
});

function enqueueDef(kind: string, title: string, front: boolean, aliases: string[]): NodeDef {
  return def({
    kind, title, aliases, glyph: front ? 'Q<' : 'Q>',
    inputs: [Q_IN, { id: 'element', label: 'element', type: Q_ELEMENT }, TIMEOUT, ERR_IN],
    outputs: [Q_OUT, TIMED_OUT, ERR_OUT],
    doc: front
      ? 'Puts a value at the front of the queue, so it is the next one taken. Use it for urgent messages such as stop. When the queue is full it waits up to the timeout (-1 waits forever) and sets timed out if no room appeared.'
      : 'Adds a value to the back of the queue. When the queue is full it waits up to the timeout for room (-1 waits forever) and sets timed out if none appeared. A queue closed while this node waits gives error 5301.',
    evaluate: (i, ctx) => flow(i, ctx, { queueOut: i.queue }, async () => {
      const q = syncFor(ctx).get('queue', i.queue);
      const r = await waitUntil(q.cond, () => {
        checkLive(q);
        if (q.max > 0 && q.items.length >= q.max) return null;
        if (front) q.items.unshift(i.element);
        else q.items.push(i.element);
        return { v: true };
      }, timeoutOf(i.timeoutMs), ctx.signal, ctx.clock);
      if (r) q.cond.notifyAll();
      return { queueOut: i.queue, timedOut: !r };
    }),
  });
}

function takeDef(kind: string, title: string, remove: boolean, aliases: string[]): NodeDef {
  return def({
    kind, title, aliases, glyph: remove ? 'Q-' : 'Q?',
    inputs: [Q_IN, TIMEOUT, ERR_IN],
    outputs: [Q_OUT, { id: 'element', label: 'element', type: Q_ELEMENT }, TIMED_OUT, ERR_OUT],
    doc: remove
      ? 'Takes the value at the front of the queue. When the queue is empty it waits up to the timeout for one (-1 waits forever); on timeout the element is the type default and timed out is set. Closing the queue wakes this node with error 5301.'
      : 'Reads the value at the front of the queue without taking it. When the queue is empty it waits up to the timeout (-1 waits forever); on timeout the element is the type default and timed out is set.',
    evaluate: (i, ctx) => flow(i, ctx, { queueOut: i.queue }, async () => {
      const q = syncFor(ctx).get('queue', i.queue);
      const r = await waitUntil(q.cond, () => {
        checkLive(q);
        if (!q.items.length) return null;
        return { v: remove ? q.items.shift() : q.items[0] };
      }, timeoutOf(i.timeoutMs), ctx.signal, ctx.clock);
      if (r && remove) q.cond.notifyAll();
      return r ? { queueOut: i.queue, element: r.v, timedOut: false } : { queueOut: i.queue, timedOut: true };
    }),
  });
}

const qFlush = def({
  kind: 'q.flush', title: 'Empty Queue', aliases: ['flush', 'clear queue', 'drain'], glyph: 'Q0',
  inputs: [Q_IN, ERR_IN],
  outputs: [Q_OUT, { id: 'remaining', label: 'remaining', type: { arrayOf: Q_ELEMENT } }, ERR_OUT],
  doc: 'Takes every value out of the queue at once and returns them as a list, front first. The queue stays open.',
  evaluate: (i, ctx) => flow(i, ctx, { queueOut: i.queue }, () => {
    const q = syncFor(ctx).get('queue', i.queue);
    const remaining = q.items.splice(0);
    q.cond.notifyAll();
    return { queueOut: i.queue, remaining };
  }),
});

const qStatus = def({
  kind: 'q.status', title: 'Queue Count', aliases: ['queue status', 'queue size', 'backlog'], glyph: 'Q#',
  inputs: [Q_IN, ERR_IN],
  outputs: [Q_OUT, { id: 'count', label: 'count', type: I32 }, { id: 'name', label: 'name', type: STR }, ERR_OUT],
  doc: 'Tells how many values wait in the queue right now, and the queue\'s name. It does not change the queue.',
  evaluate: (i, ctx) => flow(i, ctx, { queueOut: i.queue }, () => {
    const q = syncFor(ctx).get('queue', i.queue);
    return { queueOut: i.queue, count: q.items.length, name: q.name };
  }),
});

const qRelease = def({
  kind: 'q.release', title: 'Close Queue', aliases: ['release queue', 'destroy queue', 'close queue'], glyph: 'Qx',
  inputs: [Q_IN, { id: 'force', label: 'force', type: BOOL, default: false }, ERROR_ANYWAY],
  outputs: [{ id: 'remaining', label: 'remaining', type: { arrayOf: Q_ELEMENT } }, ERR_OUT],
  doc: 'Gives back this hold on the queue. A named queue stays open until every New Queue that got it has closed it, unless force is set. When the queue really closes, its remaining values come out as a list and every node still waiting on it wakes with error 5301 "The queue was released". It runs even when an error comes in.',
  evaluate: (i, ctx) => closeFlow(i, ctx, () => {
    const s = syncFor(ctx);
    const q = s.get('queue', i.queue);
    const remaining = q.items.slice();
    return { remaining: s.release(q, i.force === true) ? remaining : [] };
  }),
});

// ---- Notifiers -----------------------------------------------------------------------------------

const N_IN = ref('notifier', 'notifier');
const N_OUT = refOut('notifierOut', 'notifier', 'notifier out');

const ntfCreate = def<TypeCfg>({
  kind: 'ntf.create', title: 'New Notifier', aliases: ['notifier', 'notification', 'broadcast', 'latest value'], glyph: 'N+',
  inputs: [NAME, ERR_IN],
  outputs: (c) => [{ id: 'notifier', label: 'notifier', type: { k: 'notifier', of: c.type } }, { id: 'created', label: 'created new', type: BOOL }, ERR_OUT],
  config: typeCfg,
  doc: 'Makes a notifier: a one-value mailbox that keeps only the latest value sent. Every waiting node wakes on each new value. Use it to broadcast a state, such as stop or a new setpoint, to several loops. A name shares one notifier across subprograms in the run.',
  evaluate: (i, ctx, c) => flow(i, ctx, {}, () => {
    const { obj, created } = syncFor(ctx).obtain('notifier', String(i.name ?? ''), c.type, () => ({ seq: 0, latest: undefined }));
    return { notifier: obj.id, created };
  }),
});

const ntfSend = def({
  kind: 'ntf.send', title: 'Notify', aliases: ['send notification', 'broadcast', 'signal'], glyph: 'N>',
  inputs: [N_IN, { id: 'value', label: 'value', type: { payloadOf: 'notifier' } }, ERR_IN],
  outputs: [N_OUT, ERR_OUT],
  doc: 'Replaces the notifier\'s value and wakes every node waiting on it. Older values are not kept, so a slow reader sees only the latest one.',
  evaluate: (i, ctx) => flow(i, ctx, { notifierOut: i.notifier }, () => {
    const n = syncFor(ctx).get('notifier', i.notifier);
    n.seq++;
    n.latest = i.value;
    n.cond.notifyAll();
    return { notifierOut: i.notifier };
  }),
});

const ntfWait = def({
  kind: 'ntf.wait', title: 'Wait for Notice', aliases: ['wait on notification', 'wait notifier', 'latest value'], glyph: 'N?',
  inputs: [N_IN, TIMEOUT, { id: 'ignorePrevious', label: 'ignore previous', type: BOOL, default: false }, ERR_IN],
  outputs: [N_OUT, { id: 'value', label: 'value', type: { payloadOf: 'notifier' } }, TIMED_OUT, ERR_OUT],
  doc: 'Returns the notifier\'s latest value if this node has not seen it yet, otherwise waits for the next one, up to the timeout (-1 waits forever). Values sent while it was busy are skipped: only the newest counts. With ignore previous set it always waits for a value sent after it started. On timeout the value is the type default and timed out is set.',
  evaluate: (i, ctx) => flow(i, ctx, { notifierOut: i.notifier }, async () => {
    const n = syncFor(ctx).get('notifier', i.notifier);
    const seen = slot(ctx, `ntf.seen:${n.id}`, () => ({ seq: 0 }));
    const after = i.ignorePrevious === true ? Math.max(seen.seq, n.seq) : seen.seq;
    const r = await waitUntil(n.cond, () => {
      checkLive(n);
      return n.seq > after ? { v: n.latest } : null;
    }, timeoutOf(i.timeoutMs), ctx.signal, ctx.clock);
    if (!r) return { notifierOut: i.notifier, timedOut: true };
    seen.seq = n.seq;
    return { notifierOut: i.notifier, value: r.v, timedOut: false };
  }),
});

const ntfRelease = def({
  kind: 'ntf.release', title: 'Close Notifier', aliases: ['release notifier', 'destroy notifier'], glyph: 'Nx',
  inputs: [N_IN, { id: 'force', label: 'force', type: BOOL, default: false }, ERROR_ANYWAY],
  outputs: [ERR_OUT],
  doc: 'Gives back this hold on the notifier. When the last hold goes (or with force), every node still waiting on it wakes with error 5301. It runs even when an error comes in.',
  evaluate: (i, ctx) => closeFlow(i, ctx, () => {
    const s = syncFor(ctx);
    s.release(s.get('notifier', i.notifier), i.force === true);
    return {};
  }),
});

// ---- Semaphores ----------------------------------------------------------------------------------

const S_IN = ref('semaphore', 'semaphore');
const S_OUT = refOut('semaphoreOut', 'semaphore', 'semaphore out');

const semCreate = def({
  kind: 'sem.create', title: 'New Semaphore', aliases: ['semaphore', 'lock', 'mutex', 'critical section'], glyph: 'S+',
  inputs: [{ id: 'size', label: 'size', type: I32, default: 1 }, NAME, ERR_IN],
  outputs: [{ id: 'semaphore', label: 'semaphore', type: { k: 'semaphore' } }, { id: 'created', label: 'created new', type: BOOL }, ERR_OUT],
  doc: 'Makes a semaphore that lets at most size holders in at once. With size 1 it is a lock: wrap the code that must not overlap, such as a shared instrument, between Take Semaphore and Give Semaphore. A name shares one semaphore across subprograms in the run.',
  evaluate: (i, ctx) => flow(i, ctx, {}, () => {
    const size = Math.trunc(Number(i.size));
    if (!(size >= 1)) throw new SyncError(SYNC_BAD_INPUT, `A semaphore needs a size of 1 or more, not ${String(i.size)}.`);
    const { obj, created } = syncFor(ctx).obtain('semaphore', String(i.name ?? ''), null, () => ({ size, held: 0 }));
    return { semaphore: obj.id, created };
  }),
});

const semAcquire = def({
  kind: 'sem.acquire', title: 'Take Semaphore', aliases: ['acquire semaphore', 'lock', 'enter critical section'], glyph: 'S>',
  inputs: [S_IN, TIMEOUT, ERR_IN],
  outputs: [S_OUT, TIMED_OUT, ERR_OUT],
  doc: 'Takes one place in the semaphore, waiting up to the timeout (-1 waits forever) when it is full. On timeout it sets timed out and holds nothing, so do not give it back then.',
  evaluate: (i, ctx) => flow(i, ctx, { semaphoreOut: i.semaphore }, async () => {
    const s = syncFor(ctx).get('semaphore', i.semaphore);
    const r = await waitUntil(s.cond, () => {
      checkLive(s);
      if (s.held >= s.size) return null;
      s.held++;
      return { v: true };
    }, timeoutOf(i.timeoutMs), ctx.signal, ctx.clock);
    return { semaphoreOut: i.semaphore, timedOut: !r };
  }),
});

const semRelease = def({
  kind: 'sem.release', title: 'Give Semaphore', aliases: ['release semaphore', 'unlock', 'leave critical section'], glyph: 'S<',
  inputs: [S_IN, ERROR_ANYWAY],
  outputs: [S_OUT, ERR_OUT],
  doc: 'Gives back one place taken with Take Semaphore and wakes the next waiter. It runs even when an error comes in, so a lock is never left held. Semaphores close when the run ends.',
  evaluate: (i, ctx) => closeFlow(i, ctx, () => {
    const s = syncFor(ctx).get('semaphore', i.semaphore);
    if (s.held > 0) s.held--;
    s.cond.notifyAll();
    return { semaphoreOut: i.semaphore };
  }),
});

// ---- User events ---------------------------------------------------------------------------------

const E_IN = ref('event', 'user event');
const E_OUT = refOut('eventOut', 'event', 'user event out');

const uevCreate = def<TypeCfg>({
  kind: 'uev.create', title: 'New User Event', aliases: ['user event', 'custom event', 'message event'], glyph: 'E+',
  inputs: [NAME, ERR_IN],
  outputs: (c) => [{ id: 'event', label: 'user event', type: { k: 'userEvent', of: c.type } }, ERR_OUT],
  config: typeCfg,
  doc: 'Makes a user event that carries a value of the type set on the node. Wire it into an event structure\'s dynamic events port (Add Dynamic Events on the border) and handle it in a frame; Fire User Event then runs that frame with the value. Events fired before any event structure listens are dropped.',
  evaluate: (i, ctx, c) => flow(i, ctx, {}, () => {
    const { obj } = syncFor(ctx).obtain('userEvent', '', c.type, () => ({ subs: new Set() }));
    obj.name = String(i.name ?? '');
    return { event: obj.id };
  }),
});

const uevGenerate = def({
  kind: 'uev.generate', title: 'Fire User Event', aliases: ['generate user event', 'trigger event', 'raise event'], glyph: 'E>',
  inputs: [E_IN, { id: 'data', label: 'data', type: { payloadOf: 'event' } }, ERR_IN],
  outputs: [E_OUT, ERR_OUT],
  doc: 'Sends the value to every event structure registered for this user event. Each one queues it and runs its matching frame in turn. It does not wait for the frame to run.',
  evaluate: (i, ctx) => flow(i, ctx, { eventOut: i.event }, () => {
    const e = syncFor(ctx).get('userEvent', i.event);
    for (const s of e.subs) s.reg.push({ slot: s.slot, source: e.name || (s.reg.sources[s.slot] ?? ''), type: 'user', data: i.data });
    return { eventOut: i.event };
  }),
});

const uevDestroy = def({
  kind: 'uev.destroy', title: 'Close User Event', aliases: ['destroy user event', 'release event'], glyph: 'Ex',
  inputs: [E_IN, ERROR_ANYWAY],
  outputs: [ERR_OUT],
  doc: 'Closes the user event. Event structures stop receiving it; events already queued still run. It runs even when an error comes in.',
  evaluate: (i, ctx) => closeFlow(i, ctx, () => {
    const s = syncFor(ctx);
    s.destroy(s.get('userEvent', i.event));
    return {};
  }),
});

export const SYNC_KINDS: Record<SyncKind, string[]> = {
  queue: ['q.create', 'q.enqueue', 'q.enqueueFront', 'q.dequeue', 'q.preview', 'q.flush', 'q.status', 'q.release'],
  notifier: ['ntf.create', 'ntf.send', 'ntf.wait', 'ntf.release'],
  semaphore: ['sem.create', 'sem.acquire', 'sem.release'],
  userEvent: ['uev.create', 'uev.generate', 'uev.destroy'],
};

export function syncDefs(): NodeDef<any>[] {
  return [
    qCreate,
    enqueueDef('q.enqueue', 'Add to Queue', false, ['enqueue', 'push', 'send message', 'put']),
    enqueueDef('q.enqueueFront', 'Add to Queue Front', true, ['enqueue front', 'priority message', 'push front']),
    takeDef('q.dequeue', 'Take from Queue', true, ['dequeue', 'pop', 'receive message', 'get']),
    takeDef('q.preview', 'Peek at Queue', false, ['preview queue', 'peek']),
    qFlush, qStatus, qRelease,
    ntfCreate, ntfSend, ntfWait, ntfRelease,
    semCreate, semAcquire, semRelease,
    uevCreate, uevGenerate, uevDestroy,
  ];
}

export function registerSync(reg: NodeRegistry): void {
  for (const d of syncDefs()) reg.register(d);
}

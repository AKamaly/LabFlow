import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { compile } from '../compile';
import { FakeClock } from '../clock';
import { run } from '../scheduler';
import type { ProgramDoc } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef } from '../registry';
import { BOOL, F64, I32, STR, arr, ProgramBuilder, fakeRegistry, memIO, within, type MemIO } from '../test-fixtures';
import { liveSyncRuns } from '../sync/run-sync';
import { syncDefs } from './sync';

/** Logs its `text` setting and passes its input through, so a test can see the order things happened in. */
const tag: NodeDef<{ text: string }> = {
  kind: 'test.tag', title: 'Tag', category: 'Program', aliases: [], glyph: 'T', effects: 'io', doc: 'Logs a fixed text (test fake).',
  inputs: [{ id: 'pass', label: 'pass', type: { any: true } }],
  outputs: [{ id: 'pass', label: 'pass', type: { sameAs: 'pass' } }],
  config: z.object({ text: z.string() }),
  evaluate: (i, ctx, c) => {
    ctx.log(c.text);
    return { pass: i.pass };
  },
};

const reg = fakeRegistry([...syncDefs(), tag as NodeDef<any>]);
const ROOT = '/p/main.lfp';
const ERR: DataType = { k: 'error' };
let runSeq = 0;

function graph(docs: Record<string, ProgramDoc>) {
  const r = compile(ROOT, (p) => docs[p], reg);
  if (!r.ok) throw new Error(r.errors.map((e) => `${e.code}: ${e.message}`).join('\n'));
  return r.graph;
}

function start(docs: Record<string, ProgramDoc> | ProgramDoc, clock?: FakeClock): { io: MemIO; h: ReturnType<typeof run> } {
  const io = memIO();
  const all = 'format' in docs ? { [ROOT]: docs as ProgramDoc } : docs as Record<string, ProgramDoc>;
  const h = run(graph(all), io, `sync-${++runSeq}`, clock ? { clock } : {});
  return { io, h };
}

const tun = (id: string, dir: 'in' | 'out', mode: 'value' | 'index' | 'last' = 'value') => ({ id, dir, mode });

describe('queues', () => {
  it('producer/consumer: 100 items arrive in order across two loops', async () => {
    const doc = new ProgramBuilder().node('q', 'q.create', { type: I32 }).const('max', I32, 5).const('n', I32, 100)
      .wire('max.value', 'q.max')
      // The consumer is placed first (y 0), so it starts on an empty queue and has to wait.
      .struct('A', 'loop.for', { tunnels: [tun('q', 'in')] }, [
        (f) => f.node('enq', 'q.enqueue').wire('@in.tun:q', 'enq.queue').wire('@in.i', 'enq.element'),
      ], [], 0, 10)
      .struct('B', 'loop.for', { tunnels: [tun('q', 'in'), tun('o', 'out', 'index')] }, [
        (f) => f.node('deq', 'q.dequeue').wire('@in.tun:q', 'deq.queue').wire('deq.element', '@out.tun:o'),
      ])
      .indicator('out', arr(I32))
      .wire('q.queue', 'A.tun:q').wire('n.value', 'A.count').wire('q.queue', 'B.tun:q').wire('n.value', 'B.count')
      .wire('B.tun:o', 'out.value').doc;
    const { io, h } = start(doc);
    const res = await within(2000, h.done);
    expect(res.status).toBe('ok');
    expect(io.indicator('out')).toEqual(Array.from({ length: 100 }, (_, i) => i));
  });

  it('dequeue times out after timeoutMs with timedOut true', async () => {
    const doc = new ProgramBuilder().node('q', 'q.create', { type: F64 }).const('t', I32, 100).node('deq', 'q.dequeue')
      .indicator('timedOut', BOOL).indicator('el', F64)
      .wire('q.queue', 'deq.queue').wire('t.value', 'deq.timeoutMs').wire('deq.timedOut', 'timedOut.value').wire('deq.element', 'el.value').doc;
    const clock = new FakeClock();
    const { io, h } = start(doc, clock);
    await clock.advance(99);
    expect(io.indicator('timedOut')).toBeUndefined();
    await clock.advance(1);
    expect(await h.done).toMatchObject({ status: 'ok', durationMs: 100 });
    expect(io.indicator('timedOut')).toBe(true);
    expect(io.indicator('el')).toBe(0);
  });

  it('named queues are shared by two subprogram calls', async () => {
    const producer = new ProgramBuilder('Producer').control('v', F64, 0).const('name', STR, 'jobs')
      .node('q', 'q.create', { type: F64 }).node('enq', 'q.enqueue')
      .wire('name.value', 'q.name').wire('q.queue', 'enq.queue').wire('v.value', 'enq.element').connector(['v'], []).doc;
    const consumer = new ProgramBuilder('Consumer').indicator('y', F64).const('name', STR, 'jobs')
      .node('q', 'q.create', { type: F64 }).node('deq', 'q.dequeue')
      .wire('name.value', 'q.name').wire('q.queue', 'deq.queue').wire('deq.element', 'y.value').connector([], ['y']).doc;
    const main = new ProgramBuilder('Main').const('five', F64, 5)
      .node('s1', 'sub', { path: 'producer.lfp' }).node('s2', 'sub', { path: 'consumer.lfp' }).indicator('out', F64)
      .wire('five.value', 's1.in:v').wire('s2.out:y', 'out.value').doc;
    const { io, h } = start({ [ROOT]: main, '/p/producer.lfp': producer, '/p/consumer.lfp': consumer });
    expect((await within(1000, h.done)).status).toBe('ok');
    expect(io.indicator('out', ROOT)).toBe(5);
  });

  it('release wakes a blocked dequeue with 5301', async () => {
    const doc = new ProgramBuilder().node('q', 'q.create', { type: F64 }).node('deq', 'q.dequeue').indicator('err', ERR)
      .const('ms', F64, 20).node('w', 'time.wait').node('rel', 'q.release')
      .wire('q.queue', 'deq.queue').wire('deq.errOut', 'err.value')
      .wire('ms.value', 'w.ms').wire('q.queue', 'w.pass').wire('w.pass', 'rel.queue').doc;
    const clock = new FakeClock();
    const { io, h } = start(doc, clock);
    await clock.advance(20);
    expect((await within(1000, h.done)).status).toBe('ok');
    expect(io.indicator('err')).toEqual({ status: true, code: 5301, source: 'The queue was released' });
  });

  it('a full queue makes enqueue wait, and it times out', async () => {
    const doc = new ProgramBuilder().node('q', 'q.create', { type: F64 }).const('max', I32, 1).const('t', I32, 50)
      .const('a', F64, 1).const('b', F64, 2).node('e1', 'q.enqueue').node('e2', 'q.enqueue').node('st', 'q.status')
      .indicator('timedOut', BOOL).indicator('count', I32)
      .wire('max.value', 'q.max').wire('q.queue', 'e1.queue').wire('a.value', 'e1.element')
      .wire('e1.queueOut', 'e2.queue').wire('b.value', 'e2.element').wire('t.value', 'e2.timeoutMs')
      .wire('e2.timedOut', 'timedOut.value').wire('e2.queueOut', 'st.queue').wire('st.count', 'count.value').doc;
    const clock = new FakeClock();
    const { io, h } = start(doc, clock);
    await clock.advance(50);
    await h.done;
    expect(io.indicator('timedOut')).toBe(true);
    expect(io.indicator('count')).toBe(1);
  });

  it('flush returns every element front first and preview does not take', async () => {
    const doc = new ProgramBuilder().node('q', 'q.create', { type: F64 }).const('a', F64, 1).const('b', F64, 2).const('c', F64, 3)
      .node('e1', 'q.enqueue').node('e2', 'q.enqueue').node('e3', 'q.enqueueFront').node('pv', 'q.preview').node('fl', 'q.flush')
      .indicator('peek', F64).indicator('all', arr(F64))
      .wire('q.queue', 'e1.queue').wire('a.value', 'e1.element').wire('e1.queueOut', 'e2.queue').wire('b.value', 'e2.element')
      .wire('e2.queueOut', 'e3.queue').wire('c.value', 'e3.element').wire('e3.queueOut', 'pv.queue').wire('pv.element', 'peek.value')
      .wire('pv.queueOut', 'fl.queue').wire('fl.remaining', 'all.value').doc;
    const { io, h } = start(doc);
    await h.done;
    expect(io.indicator('peek')).toBe(3);
    expect(io.indicator('all')).toEqual([3, 1, 2]);
  });

  it('every reference is released at run end, and abort ends a blocked wait', async () => {
    const doc = new ProgramBuilder().node('q', 'q.create', { type: F64 }).node('deq', 'q.dequeue').wire('q.queue', 'deq.queue').doc;
    const { h } = start(doc);
    await new Promise((r) => setTimeout(r, 10));
    expect(liveSyncRuns()).toBeGreaterThan(0);
    h.abort();
    expect((await within(100, h.done)).status).toBe('aborted');
    expect(liveSyncRuns()).toBe(0);
  });

  it('a wrong wire into a queue port is a compile error', () => {
    const doc = new ProgramBuilder().const('x', F64, 1).node('deq', 'q.dequeue').wire('x.value', 'deq.queue').doc;
    const r = compile(ROOT, () => doc, reg);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0].message).toContain('needs a queue, notifier or user event');
  });
});

describe('notifiers', () => {
  it('notifier wait gets only the latest value', async () => {
    const clock = new FakeClock();
    const doc = new ProgramBuilder().node('n', 'ntf.create', { type: F64 }).const('c1', F64, 1).const('c2', F64, 2).const('c3', F64, 3)
      .node('s1', 'ntf.send').node('s2', 'ntf.send').node('s3', 'ntf.send').node('w1', 'ntf.wait').node('w2', 'ntf.wait')
      .const('yes', BOOL, true).const('t', I32, 10).indicator('latest', F64).indicator('again', BOOL)
      .wire('n.notifier', 's1.notifier').wire('c1.value', 's1.value').wire('s1.notifierOut', 's2.notifier').wire('c2.value', 's2.value')
      .wire('s2.notifierOut', 's3.notifier').wire('c3.value', 's3.value').wire('s3.notifierOut', 'w1.notifier')
      .wire('w1.value', 'latest.value')
      .wire('w1.notifierOut', 'w2.notifier').wire('yes.value', 'w2.ignorePrevious').wire('t.value', 'w2.timeoutMs')
      .wire('w2.timedOut', 'again.value').doc;
    const { io, h } = start(doc, clock);
    await clock.advance(10);
    expect((await h.done).status).toBe('ok');
    expect(io.indicator('latest')).toBe(3);
    expect(io.indicator('again')).toBe(true);
  });

  it('a waiting node wakes on the next send', async () => {
    const clock = new FakeClock();
    const doc = new ProgramBuilder().node('n', 'ntf.create', { type: STR }).node('w', 'ntf.wait').indicator('got', STR)
      .const('ms', F64, 30).node('d', 'time.wait').const('msg', STR, 'go').node('s', 'ntf.send')
      .wire('n.notifier', 'w.notifier').wire('w.value', 'got.value')
      .wire('ms.value', 'd.ms').wire('n.notifier', 'd.pass').wire('d.pass', 's.notifier').wire('msg.value', 's.value').doc;
    const { io, h } = start(doc, clock);
    await clock.advance(29);
    expect(io.indicator('got')).toBeUndefined();
    await clock.advance(1);
    expect(await h.done).toMatchObject({ status: 'ok', durationMs: 30 });
    expect(io.indicator('got')).toBe('go');
  });
});

describe('semaphores', () => {
  it('semaphore of size 1 serialises two loops', async () => {
    const loop = (name: string) => (f: import('../test-fixtures').DiagramBuilder) => f
      .node('acq', 'sem.acquire').node('in', 'test.tag', { text: `${name}+` }).const('ms', F64, 3).node('w', 'time.wait')
      .node('out', 'test.tag', { text: `${name}-` }).node('rel', 'sem.release')
      .wire('@in.tun:s', 'acq.semaphore').wire('acq.semaphoreOut', 'in.pass').wire('in.pass', 'w.pass').wire('ms.value', 'w.ms')
      .wire('w.pass', 'out.pass').wire('out.pass', 'rel.semaphore');
    const doc = new ProgramBuilder().node('s', 'sem.create').const('n', I32, 3)
      .struct('A', 'loop.for', { tunnels: [tun('s', 'in')] }, [loop('A')])
      .struct('B', 'loop.for', { tunnels: [tun('s', 'in')] }, [loop('B')])
      .wire('s.semaphore', 'A.tun:s').wire('s.semaphore', 'B.tun:s').wire('n.value', 'A.count').wire('n.value', 'B.count').doc;
    const { io, h } = start(doc);
    expect((await within(2000, h.done)).status).toBe('ok');
    const logs = io.logs();
    expect(logs).toHaveLength(12);
    for (let i = 0; i < logs.length; i += 2) {
      expect(logs[i].endsWith('+')).toBe(true);
      expect(logs[i + 1]).toBe(`${logs[i][0]}-`);
    }
    expect(new Set(logs.map((l) => l[0]))).toEqual(new Set(['A', 'B']));
  });

  it('acquire times out when the semaphore stays taken, and size 0 is an error', async () => {
    const clock = new FakeClock();
    const doc = new ProgramBuilder().node('s', 'sem.create').node('a1', 'sem.acquire').node('a2', 'sem.acquire').const('t', I32, 40)
      .indicator('timedOut', BOOL).const('zero', I32, 0).node('bad', 'sem.create').indicator('err', ERR)
      .wire('s.semaphore', 'a1.semaphore').wire('a1.semaphoreOut', 'a2.semaphore').wire('t.value', 'a2.timeoutMs')
      .wire('a2.timedOut', 'timedOut.value').wire('zero.value', 'bad.size').wire('bad.errOut', 'err.value').doc;
    const { io, h } = start(doc, clock);
    await clock.advance(40);
    await h.done;
    expect(io.indicator('timedOut')).toBe(true);
    expect(io.indicator('err')).toMatchObject({ status: true, code: 5303 });
  });
});

describe('user events', () => {
  it('user event fires the matching event frame', async () => {
    const clock = new FakeClock();
    const doc = new ProgramBuilder().node('ue', 'uev.create', { type: F64 }).node('ue2', 'uev.create', { type: F64 })
      .const('v', F64, 42).const('ms', F64, 20).node('w', 'time.wait').node('gen', 'uev.generate')
      .wire('ms.value', 'w.ms').wire('ue.event', 'w.pass').wire('w.pass', 'gen.event').wire('v.value', 'gen.data')
      .struct('L', 'loop.while', { tunnels: [tun('e', 'in'), tun('e2', 'in'), tun('got', 'out', 'last'), tun('ty', 'out', 'last')] }, [
        (f) => f.const('stop', BOOL, true).wire('stop.value', '@out.stop')
          .struct('E', 'event', { dynamic: [{ id: 'r1' }, { id: 'r2' }], tunnels: [tun('d', 'out'), tun('t', 'out')] }, [
            (g) => g.const('x', F64, -1).const('s', STR, 'wrong').wire('x.value', '@out.tun:d').wire('s.value', '@out.tun:t'),
            (g) => g.wire('@in.data', '@out.tun:d').wire('@in.type', '@out.tun:t'),
          ], [{ events: [{ source: 'r2', type: 'user' }] }, { events: [{ source: 'r1', type: 'user' }] }])
          .wire('@in.tun:e', 'E.reg:r1').wire('@in.tun:e2', 'E.reg:r2').wire('E.tun:d', '@out.tun:got').wire('E.tun:t', '@out.tun:ty'),
      ])
      .wire('ue.event', 'L.tun:e').wire('ue2.event', 'L.tun:e2')
      .indicator('got', F64).indicator('ty', STR).wire('L.tun:got', 'got.value').wire('L.tun:ty', 'ty.value').doc;
    const { io, h } = start(doc, clock);
    await clock.advance(20);
    expect((await within(1000, h.done)).status).toBe('ok');
    expect(io.indicator('got')).toBe(42);
    expect(io.indicator('ty')).toBe('user');
  });

  it('events fired while a frame runs queue up and run in order; the timeout frame runs when none come', async () => {
    const clock = new FakeClock();
    // Three events are fired at once; the handler frame takes 10 ms each. Then a 50 ms timeout frame stops the loop.
    const doc = new ProgramBuilder().node('ue', 'uev.create', { type: F64 }).const('ms', F64, 5).node('w', 'time.wait')
      .const('a', F64, 1).const('b', F64, 2).const('c', F64, 3)
      .node('g1', 'uev.generate').node('g2', 'uev.generate').node('g3', 'uev.generate')
      .wire('ms.value', 'w.ms').wire('ue.event', 'w.pass').wire('w.pass', 'g1.event').wire('a.value', 'g1.data')
      .wire('g1.eventOut', 'g2.event').wire('b.value', 'g2.data').wire('g2.eventOut', 'g3.event').wire('c.value', 'g3.data')
      .struct('L', 'loop.while', { tunnels: [tun('e', 'in'), tun('seen', 'out', 'index')] }, [
        (f) => f.const('to', I32, 50)
          .struct('E', 'event', { dynamic: [{ id: 'r' }], tunnels: [tun('d', 'out'), tun('stop', 'out')] }, [
            (g) => g.const('ms', F64, 10).node('busy', 'time.wait').const('no', BOOL, false)
              .wire('ms.value', 'busy.ms').wire('@in.data', 'busy.pass').wire('busy.pass', '@out.tun:d').wire('no.value', '@out.tun:stop'),
            (g) => g.const('x', F64, -1).const('yes', BOOL, true).wire('x.value', '@out.tun:d').wire('yes.value', '@out.tun:stop'),
          ], [{ events: [{ source: 'r', type: 'user' }] }, { isTimeout: true }])
          .wire('to.value', 'E.timeout').wire('@in.tun:e', 'E.reg:r').wire('E.tun:d', '@out.tun:seen').wire('E.tun:stop', '@out.stop'),
      ])
      .wire('ue.event', 'L.tun:e').indicator('seen', arr(F64)).wire('L.tun:seen', 'seen.value').doc;
    const { io, h } = start(doc, clock);
    await clock.advance(200);
    expect((await within(1000, h.done)).status).toBe('ok');
    expect(io.indicator('seen')).toEqual([1, 2, 3, -1]);
  });

  it('a frame naming an unknown dynamic event is a compile error', () => {
    const doc = new ProgramBuilder()
      .struct('E', 'event', { dynamic: [{ id: 'r' }] }, [() => {}], [{ events: [{ source: 'nope', type: 'user' }] }]).doc;
    const r = compile(ROOT, () => doc, reg);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0].message).toBe('Event Structure: frame "f0" handles "nope", which is not one of its dynamic events.');
  });
});

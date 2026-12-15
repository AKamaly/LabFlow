import { describe, expect, it } from 'vitest';
import { compile } from './compile';
import { run } from './scheduler';
import { FakeClock } from './clock';
import type { DebugController, ExecGraph, RunEvent } from './contracts';
import type { ProgramDoc } from '../shared/model/types';
import { F64, ProgramBuilder, fakeRegistry, memIO, within } from './test-fixtures';

const reg = fakeRegistry();
const ROOT = '/p/main.lfp';

function graphOf(doc: ProgramDoc, docs: Record<string, ProgramDoc> = {}): ExecGraph {
  const r = compile(ROOT, (p) => (p === ROOT ? doc : docs[p]), reg);
  if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('\n'));
  return r.graph;
}

const nodeEvents = (events: RunEvent[]) =>
  events.flatMap((e) => (e.t === 'node' ? [`${e.phase === 'start' ? '>' : '<'}${e.nodeId}`] : []));

describe('scheduler', () => {
  it('a + b -> indicator', async () => {
    const doc = new ProgramBuilder().control('a', F64, 0).control('b', F64, 0).node('add', 'num.add').indicator('sum')
      .wire('a.value', 'add.a').wire('b.value', 'add.b').wire('add.result', 'sum.value').doc;
    const io = memIO({ a: 2, b: 3 });
    const res = await run(graphOf(doc), io, 'r1').done;
    expect(res.status).toBe('ok');
    expect(io.events).toContainEqual({ t: 'indicator', program: ROOT, callPath: '', itemId: 'sum', value: 5 });
    expect(io.indicator('sum')).toBe(5);
  });

  it('an unset control reads its saved value', async () => {
    const doc = new ProgramBuilder().control('a', F64, 7).indicator('out').wire('a.value', 'out.value').doc;
    const io = memIO();
    await run(graphOf(doc), io, 'r1').done;
    expect(io.indicator('out')).toBe(7);
  });

  it('two 50 ms waits in parallel finish at 50 ms', async () => {
    const doc = new ProgramBuilder().const('ms', F64, 50).const('v', F64, 1)
      .node('w1', 'time.wait').node('w2', 'time.wait').indicator('o1').indicator('o2')
      .wire('ms.value', 'w1.ms').wire('ms.value', 'w2.ms').wire('v.value', 'w1.pass').wire('v.value', 'w2.pass')
      .wire('w1.pass', 'o1.value').wire('w2.pass', 'o2.value').doc;
    const clock = new FakeClock();
    const io = memIO();
    const h = run(graphOf(doc), io, 'r1', { clock });
    let settled = false;
    void h.done.then(() => (settled = true));
    await clock.advance(49);
    expect(settled).toBe(false);
    await clock.advance(1);
    const res = await h.done;
    expect(res).toMatchObject({ status: 'ok', durationMs: 50 });
    expect(io.indicator('o1')).toBe(1);
    expect(io.indicator('o2')).toBe(1);
  });

  it('abort settles within 1 s', async () => {   // Review Focus #1
    const doc = new ProgramBuilder().const('ms', F64, 10_000).node('w', 'time.wait').wire('ms.value', 'w.ms').doc;
    const io = memIO();
    const h = run(graphOf(doc), io, 'r1');
    await new Promise((r) => setTimeout(r, 20));
    h.abort();
    expect(await within(1000, h.done)).toMatchObject({ status: 'aborted' });
  });

  it('throw without errOut ends the run with the node id', async () => {
    const doc = new ProgramBuilder().node('bad', 'test.throw').indicator('o').wire('bad.y', 'o.value').doc;
    const res = await run(graphOf(doc), memIO(), 'r1').done;
    expect(res).toMatchObject({ status: 'error', error: { program: ROOT, path: '', nodeId: 'bad', message: 'boom' } });
  });

  it('a throw with errOut becomes an error value', async () => {
    const doc = new ProgramBuilder().const('x', F64, -1).node('e1', 'test.err').indicator('o', { k: 'error' })
      .wire('x.value', 'e1.x').wire('e1.errOut', 'o.value').doc;
    const io = memIO();
    const res = await run(graphOf(doc), io, 'r1').done;
    expect(res.status).toBe('ok');
    expect(io.indicator('o')).toEqual({ status: true, code: 42, source: 'Checked (e1): negative' });
  });

  it('errIn status true skips the node and passes the error', async () => {
    const err = { status: true, code: 7, source: 'earlier' };
    const doc = new ProgramBuilder().const('e', { k: 'error' }, err).const('x', F64, 5).node('n', 'test.err')
      .indicator('y').indicator('eo', { k: 'error' })
      .wire('e.value', 'n.errIn').wire('x.value', 'n.x').wire('n.y', 'y.value').wire('n.errOut', 'eo.value').doc;
    const io = memIO();
    await run(graphOf(doc), io, 'r1').done;
    expect(io.indicator('y')).toBe(0);
    expect(io.indicator('eo')).toEqual(err);
  });

  it('prog.stop ends the run as stopped', async () => {
    const doc = new ProgramBuilder().node('s', 'prog.stop').doc;
    expect((await run(graphOf(doc), memIO(), 'r1').done).status).toBe('stopped');
  });

  it('event order for pure nodes is deterministic', async () => {
    const doc = new ProgramBuilder()
      .control('a', F64, 1, { y: 0 }).control('b', F64, 2, { y: 10 })
      .node('m', 'num.mul', {}, 100, 20).node('s', 'num.add', {}, 100, 0).node('t', 'num.add', {}, 200, 0)
      .indicator('out', F64, { x: 300 })
      .wire('a.value', 's.a').wire('b.value', 's.b').wire('a.value', 'm.a').wire('b.value', 'm.b')
      .wire('s.result', 't.a').wire('m.result', 't.b').wire('t.result', 'out.value').doc;
    const g = graphOf(doc);
    const seen: string[][] = [];
    for (let i = 0; i < 3; i++) {
      const io = memIO();
      await run(g, io, `r${i}`).done;
      seen.push(nodeEvents(io.events));
    }
    expect(seen[0]).toEqual(['>a', '<a', '>b', '<b', '>s', '<s', '>m', '<m', '>t', '<t', '>out', '<out']);
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
  });

  it('calls debug.beforeNode before every node and emits wires only when probed', async () => {
    const doc = new ProgramBuilder().control('a', F64, 1).node('n', 'num.inc').indicator('o')
      .wire('a.value', 'n.x', 'w1').wire('n.result', 'o.value', 'w2').doc;
    const calls: string[] = [];
    const debug: DebugController = {
      highlightMs: 0, breakpoints: new Set(), probes: new Set([`${ROOT}#/w2`]),
      beforeNode: async (program, path, nodeId) => {
        calls.push(`${program}#${path}/${nodeId}`);
      },
      pause() {}, resume() {}, step() {},
    };
    const io = memIO();
    await run(graphOf(doc), io, 'r1', { debug }).done;
    expect(calls).toEqual([`${ROOT}#/a`, `${ROOT}#/n`, `${ROOT}#/o`]);
    expect(io.events.filter((e) => e.t === 'wire')).toEqual([{ t: 'wire', program: ROOT, path: '', wireId: 'w2', value: 2 }]);

    const plain = memIO();
    await run(graphOf(doc), plain, 'r2').done;
    expect(plain.events.some((e) => e.t === 'wire')).toBe(false);
  });

  it('highlight emits every wire and sleeps highlightMs after each node', async () => {
    const doc = new ProgramBuilder().control('a', F64, 1).node('n', 'num.inc').indicator('o')
      .wire('a.value', 'n.x', 'w1').wire('n.result', 'o.value', 'w2').doc;
    const debug: DebugController = {
      highlightMs: 100, breakpoints: new Set(), probes: new Set(),
      beforeNode: async () => {}, pause() {}, resume() {}, step() {},
    };
    const clock = new FakeClock();
    const io = memIO();
    const h = run(graphOf(doc), io, 'r1', { clock, debug });
    await clock.advance(300);
    expect(await h.done).toMatchObject({ status: 'ok', durationMs: 300 });
    expect(io.events.filter((e) => e.t === 'wire').map((e) => (e as { wireId: string }).wireId)).toEqual(['w1', 'w2']);
  });

  it('logs from nodes become log events', async () => {
    const doc = new ProgramBuilder().const('t', { k: 'string' }, 'hello').node('l', 'test.log').wire('t.value', 'l.text').doc;
    const io = memIO();
    await run(graphOf(doc), io, 'r1').done;
    expect(io.logs()).toEqual(['hello']);
  });
});

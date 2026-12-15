import { describe, expect, it } from 'vitest';
import { compile } from './compile';
import { run } from './scheduler';
import type { ProgramDoc } from '../shared/model/types';
import type { DataType } from '../shared/types/datatype';
import { BOOL, F64, I32, STR, arr, ProgramBuilder, fakeRegistry, memIO, within, type MemIO } from './test-fixtures';
import type { RunResult } from './contracts';

const reg = fakeRegistry();
const ROOT = '/p/main.lfp';

async function runDoc(doc: ProgramDoc, controls: Record<string, unknown> = {}): Promise<{ res: RunResult; io: MemIO }> {
  const r = compile(ROOT, () => doc, reg);
  if (!r.ok) throw new Error(r.errors.map((e) => `${e.code}: ${e.message}`).join('\n'));
  const io = memIO(controls);
  const res = await run(r.graph, io, 'r1').done;
  return { res, io };
}

const tun = (id: string, dir: 'in' | 'out', mode: 'value' | 'index' | 'last' = 'value', useDefault?: boolean) =>
  ({ id, dir, mode, ...(useDefault ? { useDefault } : {}) });

describe('for and while loops', () => {
  it('for 5 with i indexed out -> [0,1,2,3,4]', async () => {
    const doc = new ProgramBuilder().const('n', I32, 5).indicator('out', arr(I32))
      .struct('L', 'loop.for', { tunnels: [tun('o', 'out', 'index')] }, [(f) => f.wire('@in.i', '@out.tun:o')])
      .wire('n.value', 'L.count').wire('L.tun:o', 'out.value').doc;
    const { res, io } = await runDoc(doc);
    expect(res.status).toBe('ok');
    expect(io.indicator('out')).toEqual([0, 1, 2, 3, 4]);
  });

  it('auto-index over [7,8,9] runs 3 times', async () => {
    const doc = new ProgramBuilder().const('xs', arr(F64), [7, 8, 9]).indicator('ys', arr(F64)).indicator('lastI', I32)
      .struct('L', 'loop.for', { tunnels: [tun('a', 'in', 'index'), tun('o', 'out', 'index'), tun('li', 'out', 'last')] }, [
        (f) => f.node('inc', 'num.inc').wire('@in.tun:a', 'inc.x').wire('inc.result', '@out.tun:o').wire('@in.i', '@out.tun:li'),
      ])
      .wire('xs.value', 'L.tun:a').wire('L.tun:o', 'ys.value').wire('L.tun:li', 'lastI.value').doc;
    const { io } = await runDoc(doc);
    expect(io.indicator('ys')).toEqual([8, 9, 10]);
    expect(io.indicator('lastI')).toBe(2);
  });

  it('the count is the smaller of count and the list length', async () => {
    const doc = new ProgramBuilder().const('xs', arr(F64), [7, 8, 9]).const('n', I32, 2).indicator('ys', arr(F64))
      .struct('L', 'loop.for', { tunnels: [tun('a', 'in', 'index'), tun('o', 'out', 'index')] }, [
        (f) => f.wire('@in.tun:a', '@out.tun:o'),
      ])
      .wire('xs.value', 'L.tun:a').wire('n.value', 'L.count').wire('L.tun:o', 'ys.value').doc;
    const { io } = await runDoc(doc);
    expect(io.indicator('ys')).toEqual([7, 8]);
  });

  it('a count of 0 gives [] for index tunnels, the default for last tunnels and the init for shift registers', async () => {
    const doc = new ProgramBuilder().const('n', I32, 0).const('init', F64, 4)
      .indicator('idx', arr(I32)).indicator('last', I32).indicator('sr', F64)
      .struct('L', 'loop.for', { tunnels: [tun('o', 'out', 'index'), tun('l', 'out', 'last')], shifts: [{ id: 's', type: F64 }] }, [
        (f) => f.wire('@in.i', '@out.tun:o').wire('@in.i', '@out.tun:l').wire('@in.sr:s', '@out.sr:s'),
      ])
      .wire('n.value', 'L.count').wire('init.value', 'L.sr:s')
      .wire('L.tun:o', 'idx.value').wire('L.tun:l', 'last.value').wire('L.sr:s', 'sr.value').doc;
    const { io } = await runDoc(doc);
    expect(io.indicator('idx')).toEqual([]);
    expect(io.indicator('last')).toBe(0);
    expect(io.indicator('sr')).toBe(4);
  });

  it('shift register sums 1..10 to 55', async () => {
    const doc = new ProgramBuilder().const('n', I32, 10).indicator('sum', F64)
      .struct('L', 'loop.for', { shifts: [{ id: 's', type: F64 }] }, [
        (f) => f.node('inc', 'num.inc').node('add', 'num.add')
          .wire('@in.i', 'inc.x').wire('@in.sr:s', 'add.a').wire('inc.result', 'add.b').wire('add.result', '@out.sr:s'),
      ])
      .wire('n.value', 'L.count').wire('L.sr:s', 'sum.value').doc;
    const { io } = await runDoc(doc);
    expect(io.indicator('sum')).toBe(55);
  });

  it('while stop when i >= 3 runs 4 times', async () => {
    const doc = new ProgramBuilder().indicator('is', arr(I32))
      .struct('W', 'loop.while', { tunnels: [tun('o', 'out', 'index')] }, [
        (f) => f.const('three', F64, 3).node('ge', 'cmp.ge')
          .wire('@in.i', 'ge.x').wire('three.value', 'ge.y').wire('ge.result', '@out.stop').wire('@in.i', '@out.tun:o'),
      ])
      .wire('W.tun:o', 'is.value').doc;
    const { io } = await runDoc(doc);
    expect(io.indicator('is')).toEqual([0, 1, 2, 3]);
  });

  it('stopWhen false continues while the condition is true', async () => {
    const doc = new ProgramBuilder().indicator('n', I32)
      .struct('W', 'loop.while', { stopWhen: 'false', tunnels: [tun('o', 'out', 'last')] }, [
        (f) => f.const('two', F64, 2).node('lt', 'cmp.lt')
          .wire('@in.i', 'lt.x').wire('two.value', 'lt.y').wire('lt.result', '@out.stop').wire('@in.i', '@out.tun:o'),
      ])
      .wire('W.tun:o', 'n.value').doc;
    const { io } = await runDoc(doc);
    expect(io.indicator('n')).toBe(2);
  });

  it('a control inside a loop is read on every iteration', async () => {
    const doc = new ProgramBuilder().indicator('n', I32)
      .struct('W', 'loop.while', { tunnels: [tun('o', 'out', 'last')] }, [
        (f) => f.node('stop', 'terminal', { item: 'stop' }).wire('stop.value', '@out.stop').wire('@in.i', '@out.tun:o'),
      ])
      .wire('W.tun:o', 'n.value').doc;
    doc.panel.items.push({ id: 'stop', kind: 'button', role: 'control', label: 'Stop', showLabel: true, x: 0, y: 0, w: 60, h: 24,
      type: BOOL, value: false, props: {} });
    const r = compile(ROOT, () => doc, reg);
    if (!r.ok) throw new Error(r.errors[0].message);
    let reads = 0;
    const io = memIO();
    io.readControl = () => ++reads >= 5;
    await run(r.graph, io, 'r1').done;
    expect(io.indicator('n')).toBe(4);
  });

  it('abort inside a tight while settles within 1 s', async () => {
    const doc = new ProgramBuilder()
      .struct('W', 'loop.while', {}, [
        (f) => f.const('never', F64, 1e15).node('ge', 'cmp.ge').wire('@in.i', 'ge.x').wire('never.value', 'ge.y').wire('ge.result', '@out.stop'),
      ]).doc;
    const r = compile(ROOT, () => doc, reg);
    if (!r.ok) throw new Error(r.errors[0].message);
    const h = run(r.graph, memIO(), 'r1');
    await new Promise((res) => setTimeout(res, 50));
    h.abort();
    expect(await within(1000, h.done)).toMatchObject({ status: 'aborted' });
  });

  it('100,000 iterations of 5 pure nodes in under 2 s', async () => {
    const doc = new ProgramBuilder().const('n', I32, 100_000).indicator('out', F64)
      .struct('L', 'loop.for', { shifts: [{ id: 's', type: F64 }] }, [
        (f) => f.node('n1', 'num.inc').node('n2', 'num.add').node('n3', 'num.sub').node('n4', 'num.add').node('n5', 'num.inc')
          .wire('@in.i', 'n1.x').wire('@in.sr:s', 'n2.a').wire('n1.result', 'n2.b')
          .wire('n2.result', 'n3.a').wire('@in.i', 'n3.b').wire('n3.result', 'n4.a').wire('@in.i', 'n4.b')
          .wire('n4.result', 'n5.x').wire('n5.result', '@out.sr:s'),
      ])
      .wire('n.value', 'L.count').wire('L.sr:s', 'out.value').doc;
    const r = compile(ROOT, () => doc, reg);
    if (!r.ok) throw new Error(r.errors[0].message);
    const io = memIO();
    const t0 = performance.now();
    const res = await run(r.graph, io, 'r1').done;
    const ms = performance.now() - t0;
    expect(res.status).toBe('ok');
    expect(io.indicator('out')).toBe(5_000_150_000);   // sum over i of (i + 2)
    expect(ms).toBeLessThan(2000);
  });
});

describe('case and sequence', () => {
  const caseDoc = (sel: DataType, matches: { match?: string[]; isDefault?: boolean }[], values: number[]) => {
    const b = new ProgramBuilder().control('sel', sel, 0).indicator('out', F64)
      .struct('C', 'case', { tunnels: [tun('o', 'out')] },
        values.map((v) => (f) => f.const('k', F64, v).wire('k.value', '@out.tun:o')), matches)
      .wire('sel.value', 'C.select').wire('C.tun:o', 'out.value');
    return b.doc;
  };

  it('bool case picks the true frame', async () => {
    const doc = caseDoc(BOOL, [{ match: ['false'] }, { match: ['true'] }], [10, 20]);
    expect((await runDoc(doc, { sel: true })).io.indicator('out')).toBe(20);
    expect((await runDoc(doc, { sel: false })).io.indicator('out')).toBe(10);
  });

  it('integer case matches 2..5 and falls back to default', async () => {
    const doc = caseDoc(I32, [{ match: ['1'] }, { match: ['2..5'] }, { isDefault: true }], [1, 2, 99]);
    expect((await runDoc(doc, { sel: 1 })).io.indicator('out')).toBe(1);
    expect((await runDoc(doc, { sel: 3 })).io.indicator('out')).toBe(2);
    expect((await runDoc(doc, { sel: 5 })).io.indicator('out')).toBe(2);
    expect((await runDoc(doc, { sel: 9 })).io.indicator('out')).toBe(99);
  });

  it('integer matches take comma lists and open ranges', async () => {
    const doc = caseDoc(I32, [{ match: ['-3, 7'] }, { match: ['10..'] }, { isDefault: true }], [1, 2, 0]);
    expect((await runDoc(doc, { sel: -3 })).io.indicator('out')).toBe(1);
    expect((await runDoc(doc, { sel: 7 })).io.indicator('out')).toBe(1);
    expect((await runDoc(doc, { sel: 1000 })).io.indicator('out')).toBe(2);
    expect((await runDoc(doc, { sel: 8 })).io.indicator('out')).toBe(0);
  });

  it('enum case matches item names', async () => {
    const doc = caseDoc({ k: 'enum', items: ['idle', 'run', 'done'] }, [{ match: ['idle'] }, { match: ['run, done'] }], [1, 2]);
    expect((await runDoc(doc, { sel: 0 })).io.indicator('out')).toBe(1);
    expect((await runDoc(doc, { sel: 1 })).io.indicator('out')).toBe(2);
    expect((await runDoc(doc, { sel: 2 })).io.indicator('out')).toBe(2);
  });

  it('string case is exact and case-sensitive', async () => {
    const doc = caseDoc(STR, [{ match: ['Go'] }, { isDefault: true }], [1, 0]);
    expect((await runDoc(doc, { sel: 'Go' })).io.indicator('out')).toBe(1);
    expect((await runDoc(doc, { sel: 'go' })).io.indicator('out')).toBe(0);
    expect((await runDoc(doc, { sel: 'Go ' })).io.indicator('out')).toBe(0);
  });

  it('a case passes in tunnels into the chosen frame', async () => {
    const doc = new ProgramBuilder().control('sel', BOOL, true).control('x', F64, 4).indicator('out', F64)
      .struct('C', 'case', { tunnels: [tun('a', 'in'), tun('o', 'out')] }, [
        (f) => f.node('inc', 'num.inc').wire('@in.tun:a', 'inc.x').wire('inc.result', '@out.tun:o'),
        (f) => f.wire('@in.tun:a', '@out.tun:o'),
      ], [{ match: ['true'] }, { match: ['false'] }])
      .wire('sel.value', 'C.select').wire('x.value', 'C.tun:a').wire('C.tun:o', 'out.value').doc;
    expect((await runDoc(doc, { sel: true })).io.indicator('out')).toBe(5);
    expect((await runDoc(doc, { sel: false })).io.indicator('out')).toBe(4);
  });

  it('sequence runs frames in order (log order a, b, c)', async () => {
    const logFrame = (text: string) => (f: import('./test-fixtures').DiagramBuilder) =>
      f.const('t', STR, text).node('l', 'test.log').wire('t.value', 'l.text');
    const doc = new ProgramBuilder()
      .struct('S', 'sequence', {}, [logFrame('a'), logFrame('b'), logFrame('c')]).doc;
    const { io } = await runDoc(doc);
    expect(io.logs()).toEqual(['a', 'b', 'c']);
  });

  it('a sequence out tunnel written in frame 0 is readable in frame 1', async () => {
    const doc = new ProgramBuilder().control('x', F64, 1).indicator('out', F64)
      .struct('S', 'sequence', { tunnels: [tun('a', 'in'), tun('v', 'out')] }, [
        (f) => f.node('inc', 'num.inc').wire('@in.tun:a', 'inc.x').wire('inc.result', '@out.tun:v'),
        (f) => f.node('inc', 'num.inc').wire('@in.tun:v', 'inc.x').wire('inc.result', '@out.tun:v'),
      ])
      .wire('x.value', 'S.tun:a').wire('S.tun:v', 'out.value').doc;
    expect((await runDoc(doc)).io.indicator('out')).toBe(3);
  });

  it('useDefault tunnel gives 0 from a frame that does not wire it', async () => {
    const doc = new ProgramBuilder().control('sel', BOOL, false).indicator('out', F64)
      .struct('C', 'case', { tunnels: [tun('o', 'out', 'value', true)] }, [
        (f) => f.const('k', F64, 7).wire('k.value', '@out.tun:o'),
        () => {},
      ], [{ match: ['true'] }, { match: ['false'] }])
      .wire('sel.value', 'C.select').wire('C.tun:o', 'out.value').doc;
    expect((await runDoc(doc, { sel: false })).io.indicator('out')).toBe(0);
    expect((await runDoc(doc, { sel: true })).io.indicator('out')).toBe(7);
  });

  it('a case inside a loop counts the even iterations', async () => {
    const doc = new ProgramBuilder().const('n', I32, 6).indicator('evens', F64)
      .struct('L', 'loop.for', { shifts: [{ id: 's', type: F64 }] }, [
        (f) => f.struct('C', 'case', { tunnels: [tun('in', 'in'), tun('o', 'out')] }, [
          (g) => g.node('inc', 'num.inc').wire('@in.tun:in', 'inc.x').wire('inc.result', '@out.tun:o'),
          (g) => g.wire('@in.tun:in', '@out.tun:o'),
        ], [{ match: ['0, 2, 4'] }, { isDefault: true }])
          .wire('@in.i', 'C.select').wire('@in.sr:s', 'C.tun:in').wire('C.tun:o', '@out.sr:s'),
      ])
      .wire('n.value', 'L.count').wire('L.sr:s', 'evens.value').doc;
    expect((await runDoc(doc)).io.indicator('evens')).toBe(3);
  });
});

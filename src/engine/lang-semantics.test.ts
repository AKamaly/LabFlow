// LabVIEW-equivalent language semantics. Uninitialized shift registers (functional globals), the
// Feedback Node, subprogram reentrancy, conditional and concatenating tunnels, the For Loop stop terminal, and Case
// selectors (error clusters, integer lists and ranges, text without regard to case).
import { describe, expect, it } from 'vitest';
import type { ProgramDoc, Reentrancy } from '../shared/model/types';
import type { DataType, ErrorValue } from '../shared/types/datatype';
import { caseMatchers } from './case-match';
import { FakeClock } from './clock';
import { compile } from './compile';
import { buildMatchers, buildPackedLib, packedLibResolver } from './packlib';
import { run } from './scheduler';
import { BOOL, compileDocs, diagram, errorsOf, F64, frame, I32, item, konst, list, node, program, reg, runDocs, STR, term, wire }
  from './structures/test-docs';
import { memIO } from './test-fixtures';

const MAIN = '/p/main.lfp';
const ERR: DataType = { k: 'error' };
const withMode = (doc: ProgramDoc, reentrancy: Reentrancy | undefined): ProgramDoc => {
  const d = { ...doc };
  if (reentrancy) d.reentrancy = reentrancy;
  else delete d.reentrancy;
  return d;
};

// ---- 1. Uninitialized shift registers ------------------------------------------------------------------------

/** An outer For loop runs an inner For loop (2 passes) 3 times; the inner shift register adds 1 per pass. */
function nestedCounter(initialized: boolean): ProgramDoc {
  const inner = node('inner', 'loop.for', { shifts: [{ id: 's', type: I32 }] }, [frame('f0', diagram(
    [konst('one', I32, 1), node('add', 'num.add')],
    [wire('@in.sr:s', 'add.a'), wire('one.value', 'add.b'), wire('add.value', '@out.sr:s')],
  ))]);
  const outerNodes = [konst('two', I32, 2), inner, ...(initialized ? [konst('zero', I32, 0)] : [])];
  const outerWires = [wire('two.value', 'inner.count'), wire('inner.sr:s', '@out.tun:o'),
    ...(initialized ? [wire('zero.value', 'inner.sr:s')] : [])];
  return program('Nested', [item('out', 'indicator', list(I32), [])], diagram([
    konst('three', I32, 3),
    node('outer', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode: 'index' }] }, [frame('f0', diagram(outerNodes, outerWires))]),
    term('out'),
  ], [wire('three.value', 'outer.count'), wire('outer.tun:o', 'out.value')]));
}

describe('uninitialized shift registers keep their value', () => {
  it('across runs of the loop inside one program run', async () => {
    const { result, io } = await runDocs(MAIN, { [MAIN]: nestedCounter(false) });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual([2, 4, 6]);
  });

  it('an initialized shift register starts from its wire on every run of the loop, as before', async () => {
    const { io } = await runDocs(MAIN, { [MAIN]: nestedCounter(true) });
    expect(io.indicator('out')).toEqual([2, 2, 2]);
  });

  it('every program run starts from the type default', async () => {
    const files = { [MAIN]: nestedCounter(false) };
    expect((await runDocs(MAIN, files)).io.indicator('out')).toEqual([2, 4, 6]);
    expect((await runDocs(MAIN, files)).io.indicator('out')).toEqual([2, 4, 6]);
  });
});

// ---- 1 + 3. Functional globals and reentrancy ------------------------------------------------------------------

const FGV = '/p/store.lfp';
const ACC = '/p/acc.lfp';

/** A functional global: set true stores value; set false gives back what was stored. One-pass While loop, uninitialized register. */
function storeFgv(reentrancy?: Reentrancy): ProgramDoc {
  const caseNode = node('c', 'case', { tunnels: [{ id: 'v', dir: 'in' }, { id: 'old', dir: 'in' }, { id: 'o', dir: 'out' }] }, [
    frame('f0', diagram([], [wire('@in.tun:v', '@out.tun:o')]), { match: ['true'] }),
    frame('f1', diagram([], [wire('@in.tun:old', '@out.tun:o')]), { match: ['false'] }),
  ]);
  const loop = node('L', 'loop.while', { tunnels: [{ id: 'set', dir: 'in' }, { id: 'v', dir: 'in' }], shifts: [{ id: 's', type: F64 }] },
    [frame('f0', diagram([konst('stop', BOOL, true), caseNode], [
      wire('@in.tun:set', 'c.select'), wire('@in.tun:v', 'c.tun:v'), wire('@in.sr:s', 'c.tun:old'),
      wire('c.tun:o', '@out.sr:s'), wire('stop.value', '@out.stop'),
    ]))]);
  return program('Store', [item('set', 'control', BOOL, false), item('value', 'control', F64, 0), item('stored', 'indicator', F64, 0)],
    diagram([term('set'), term('value'), loop, term('stored')],
      [wire('set.value', 'L.tun:set'), wire('value.value', 'L.tun:v'), wire('L.sr:s', 'stored.value')]),
    { inputs: ['set', 'value'], outputs: ['stored'] }, reentrancy ? { reentrancy } : {});
}

/** Stores 42 through one call site, then reads through another (a two-frame Sequence orders them). */
function setThenGet(): ProgramDoc {
  return program('Main', [item('got', 'indicator', F64, -1)], diagram([
    node('seq', 'sequence', { tunnels: [{ id: 'g', dir: 'out' }] }, [
      frame('f0', diagram([konst('t', BOOL, true), konst('v', F64, 42), node('put', 'sub', { path: 'store.lfp' })],
        [wire('t.value', 'put.in:set'), wire('v.value', 'put.in:value')])),
      frame('f1', diagram([konst('f', BOOL, false), node('get', 'sub', { path: 'store.lfp' })],
        [wire('f.value', 'get.in:set'), wire('get.out:stored', '@out.tun:g')])),
    ]),
    term('got'),
  ], [wire('seq.tun:g', 'got.value')]));
}

/** Adds x to a running total kept in an uninitialized register. */
function accumulator(reentrancy?: Reentrancy): ProgramDoc {
  const loop = node('L', 'loop.for', { tunnels: [{ id: 'x', dir: 'in' }], shifts: [{ id: 'tot', type: F64 }] }, [frame('f0', diagram(
    [node('add', 'num.add')], [wire('@in.sr:tot', 'add.a'), wire('@in.tun:x', 'add.b'), wire('add.value', '@out.sr:tot')],
  ))]);
  return program('Acc', [item('x', 'control', F64, 0), item('total', 'indicator', F64, 0)],
    diagram([konst('one', I32, 1), term('x'), loop, term('total')],
      [wire('one.value', 'L.count'), wire('x.value', 'L.tun:x'), wire('L.sr:tot', 'total.value')]),
    { inputs: ['x'], outputs: ['total'] }, reentrancy ? { reentrancy } : {});
}

/** Calls the accumulator with 1 three times from one call site in a loop, and once more from a second call site. */
function accCaller(): ProgramDoc {
  return program('Main', [item('runs', 'indicator', list(F64), []), item('other', 'indicator', F64, -1)], diagram([
    konst('n', I32, 3),
    node('loop', 'loop.for', { tunnels: [{ id: 'r', dir: 'out', mode: 'index' }] }, [frame('f0', diagram(
      [konst('one', F64, 1), node('a', 'sub', { path: 'acc.lfp' })], [wire('one.value', 'a.in:x'), wire('a.out:total', '@out.tun:r')],
    ))]),
    node('seq', 'sequence', { tunnels: [{ id: 'in', dir: 'in' }, { id: 'o', dir: 'out' }] }, [frame('f0', diagram(
      [konst('one', F64, 1), node('b', 'sub', { path: 'acc.lfp' })], [wire('one.value', 'b.in:x'), wire('b.out:total', '@out.tun:o')],
    ))]),
    term('runs'), term('other'),
  // The loop's list goes into the Sequence only to make the second call site run after the loop.
  ], [wire('n.value', 'loop.count'), wire('loop.tun:r', 'runs.value'), wire('loop.tun:r', 'seq.tun:in'), wire('seq.tun:o', 'other.value')]));
}

describe('functional globals and subprogram reentrancy', () => {
  it('a non-reentrant functional global stores a value through one call site and gives it back through another', async () => {
    const { result, io } = await runDocs(MAIN, { [MAIN]: setThenGet(), [FGV]: storeFgv('nonReentrant') });
    expect(result.status).toBe('ok');
    expect(io.indicator('got')).toBe(42);
  });

  it('a preallocated clone keeps one instance per call site, so the other call site reads the default', async () => {
    const { io } = await runDocs(MAIN, { [MAIN]: setThenGet(), [FGV]: storeFgv('preallocated') });
    expect(io.indicator('got')).toBe(0);
  });

  it('a file saved before the setting (no reentrancy) behaves as one instance per call site', async () => {
    const { io } = await runDocs(MAIN, { [MAIN]: setThenGet(), [FGV]: storeFgv(undefined) });
    expect(io.indicator('got')).toBe(0);
  });

  const accCases: [Reentrancy | undefined, number[], number][] = [
    ['nonReentrant', [1, 2, 3], 4],   // one instance for the whole run
    ['preallocated', [1, 2, 3], 1],   // one per call site: the loop's call site counts, the other starts fresh
    [undefined, [1, 2, 3], 1],        // legacy files: as preallocated
    ['shared', [1, 1, 1], 1],         // a fresh instance per call
  ];
  for (const [mode, runs, other] of accCases) {
    it(`an accumulator called repeatedly: ${mode ?? 'no setting'} gives ${JSON.stringify(runs)} then ${other}`, async () => {
      const { result, io } = await runDocs(MAIN, { [MAIN]: accCaller(), [ACC]: accumulator(mode) });
      expect(result.status).toBe('ok');
      expect(io.indicator('runs')).toEqual(runs);
      expect(io.indicator('other')).toBe(other);
    });
  }

  it('the memory belongs to one run', async () => {
    const files = { [MAIN]: accCaller(), [ACC]: accumulator('nonReentrant') };
    await runDocs(MAIN, files);
    expect((await runDocs(MAIN, files)).io.indicator('runs')).toEqual([1, 2, 3]);
  });
});

/** Waits ms, then doubles x. */
function slowDouble(reentrancy: Reentrancy): ProgramDoc {
  return program('Slow', [item('x', 'control', F64, 0), item('y', 'indicator', F64, 0)], diagram([
    term('x'), konst('ms', F64, 50), node('wait', 'time.wait'), node('seq', 'sequence', { tunnels: [{ id: 'x', dir: 'in' }, { id: 'y', dir: 'out' }] },
      [frame('f0', diagram([node('m', 'num.mul'), konst('k', F64, 2)], [wire('@in.tun:x', 'm.a'), wire('k.value', 'm.b'), wire('m.value', '@out.tun:y')]))]),
    term('y'),
  ], [wire('ms.value', 'wait.ms'), wire('x.value', 'seq.tun:x'), wire('seq.tun:y', 'y.value')]),
  { inputs: ['x'], outputs: ['y'] }, { reentrancy });
}

function twoParallelCalls(): ProgramDoc {
  return program('Main', [item('o1', 'indicator', F64, 0), item('o2', 'indicator', F64, 0)], diagram([
    konst('a', F64, 3), konst('b', F64, 5), node('s1', 'sub', { path: 'slow.lfp' }), node('s2', 'sub', { path: 'slow.lfp' }), term('o1'), term('o2'),
  ], [wire('a.value', 's1.in:x'), wire('b.value', 's2.in:x'), wire('s1.out:y', 'o1.value'), wire('s2.out:y', 'o2.value')]));
}

describe('non-reentrant calls are serialized', () => {
  async function timed(mode: Reentrancy): Promise<{ ms: number; o1: unknown; o2: unknown }> {
    const c = compileDocs(MAIN, { [MAIN]: twoParallelCalls(), '/p/slow.lfp': slowDouble(mode) });
    if (!c.ok) throw new Error(errorsOf(c).join('\n'));
    const clock = new FakeClock();
    const io = memIO();
    const h = run(c.graph, io, 'r-serial', { clock });
    let settled = false;
    void h.done.then(() => {
      settled = true;
    });
    for (let k = 0; k < 10 && !settled; k++) await clock.advance(50);
    const res = await h.done;
    expect(res.status).toBe('ok');
    return { ms: res.durationMs, o1: io.indicator('o1'), o2: io.indicator('o2') };
  }

  it('two parallel calls of a non-reentrant program wait for each other', async () => {
    expect(await timed('nonReentrant')).toEqual({ ms: 100, o1: 6, o2: 10 });
  });

  it('two parallel calls of a reentrant program overlap', async () => {
    expect(await timed('preallocated')).toEqual({ ms: 50, o1: 6, o2: 10 });
    expect(await timed('shared')).toEqual({ ms: 50, o1: 6, o2: 10 });
  });
});

// ---- 2. Feedback Node ------------------------------------------------------------------------------------------

/** A For loop of `n` passes: out = feedback(out + 1), the previous values collected by an index tunnel. */
function feedbackLoop(withInit: boolean, n = 5): { loop: ReturnType<typeof node>; extra: ReturnType<typeof konst>[] } {
  const inner = [konst('one', F64, 1), node('fb', 'feedback', { type: F64 }), node('add', 'num.add'), ...(withInit ? [konst('ten', F64, 10)] : [])];
  const wires = [wire('fb.out', 'add.a'), wire('one.value', 'add.b'), wire('add.value', 'fb.in'), wire('fb.out', '@out.tun:o'),
    ...(withInit ? [wire('ten.value', 'fb.init')] : [])];
  return {
    loop: node('L', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode: 'index' }] }, [frame('f0', diagram(inner, wires))]),
    extra: [konst('n', I32, n)],
  };
}

function feedbackProgram(withInit: boolean): ProgramDoc {
  const { loop, extra } = feedbackLoop(withInit);
  return program('FB', [item('out', 'indicator', list(F64), [])], diagram([...extra, loop, term('out')],
    [wire('n.value', 'L.count'), wire('L.tun:o', 'out.value')]));
}

/** The feedback loop run twice by an outer loop. */
function feedbackTwice(withInit: boolean): ProgramDoc {
  const { loop, extra } = feedbackLoop(withInit, 3);
  return program('FB2', [item('out', 'indicator', list(list(F64)), [])], diagram([
    konst('two', I32, 2),
    node('outer', 'loop.for', { tunnels: [{ id: 'r', dir: 'out', mode: 'index' }] }, [frame('f0', diagram([...extra, loop],
      [wire('n.value', 'L.count'), wire('L.tun:o', '@out.tun:r')]))]),
    term('out'),
  ], [wire('two.value', 'outer.count'), wire('outer.tun:r', 'out.value')]));
}

describe('Feedback Node', () => {
  it('gives the previous iteration\'s value, starting from the initializer', async () => {
    const { result, io } = await runDocs(MAIN, { [MAIN]: feedbackProgram(true) });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual([10, 11, 12, 13, 14]);
  });

  it('starts from the type default without an initializer', async () => {
    const { io } = await runDocs(MAIN, { [MAIN]: feedbackProgram(false) });
    expect(io.indicator('out')).toEqual([0, 1, 2, 3, 4]);
  });

  it('a wired initializer applies on every loop start; an unwired one carries over like an uninitialized shift register', async () => {
    expect((await runDocs(MAIN, { [MAIN]: feedbackTwice(true) })).io.indicator('out')).toEqual([[10, 11, 12], [10, 11, 12]]);
    expect((await runDocs(MAIN, { [MAIN]: feedbackTwice(false) })).io.indicator('out')).toEqual([[0, 1, 2], [3, 4, 5]]);
  });

  it('keeps its value across calls of a non-reentrant program (a call counter)', async () => {
    const counter = program('Count', [item('n', 'indicator', F64, 0)], diagram([
      konst('one', I32, 1),
      node('L', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode: 'last' }] }, [frame('f0', diagram(
        [node('fb', 'feedback', { type: F64 }), node('inc', 'num.inc')],
        [wire('fb.out', 'inc.x'), wire('inc.value', 'fb.in'), wire('inc.value', '@out.tun:o')],
      ))]),
      term('n'),
    ], [wire('one.value', 'L.count'), wire('L.tun:o', 'n.value')]), { inputs: [], outputs: ['n'] }, { reentrancy: 'nonReentrant' });
    const main = program('Main', [item('seen', 'indicator', list(F64), [])], diagram([
      konst('k', I32, 4),
      node('loop', 'loop.for', { tunnels: [{ id: 'r', dir: 'out', mode: 'index' }] }, [frame('f0', diagram(
        [node('c', 'sub', { path: 'count.lfp' })], [wire('c.out:n', '@out.tun:r')],
      ))]),
      term('seen'),
    ], [wire('k.value', 'loop.count'), wire('loop.tun:r', 'seen.value')]));
    const { io } = await runDocs(MAIN, { [MAIN]: main, '/p/count.lfp': counter });
    expect(io.indicator('seen')).toEqual([1, 2, 3, 4]);
  });

  it('works in a While loop and a Timed Loop', async () => {
    const body = (stopAt: number) => diagram(
      [konst('one', F64, 1), node('fb', 'feedback', { type: F64 }), node('add', 'num.add'), konst('lim', F64, stopAt), node('ge', 'cmp.ge')],
      [wire('fb.out', 'add.a'), wire('one.value', 'add.b'), wire('add.value', 'fb.in'), wire('add.value', 'ge.a'), wire('lim.value', 'ge.b'),
        wire('ge.value', '@out.stop'), wire('add.value', '@out.tun:o')]);
    for (const kind of ['loop.while', 'loop.timed']) {
      const doc = program('W', [item('out', 'indicator', F64, 0)], diagram([
        node('L', kind, { tunnels: [{ id: 'o', dir: 'out', mode: 'last' }], ...(kind === 'loop.timed' ? { periodMs: 1 } : {}) },
          [frame('f0', body(4))]), term('out'),
      ], [wire('L.tun:o', 'out.value')]));
      const { result, io } = await runDocs(MAIN, { [MAIN]: doc });
      expect(result.status, kind).toBe('ok');
      expect(io.indicator('out'), kind).toBe(4);
    }
  });

  it('outside a loop it is a plain compile error', () => {
    const doc = program('X', [], diagram([konst('a', F64, 1), node('fb', 'feedback', { type: F64 })], [wire('a.value', 'fb.in')]));
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: doc }))).toEqual([
      'Feedback Node: put it directly inside a For, While or Timed Loop. It gives the value its input had on the previous iteration, so it needs a loop around it.',
    ]);
  });

  it('needs its input wired and refuses a wire of another type', () => {
    const unwired = program('U', [], diagram([konst('n', I32, 2), node('L', 'loop.for', {}, [frame('f0', diagram([node('fb', 'feedback', { type: F64 })], []))])],
      [wire('n.value', 'L.count')]));
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: unwired }))).toEqual(['Feedback Node: its input needs a wire (the value to give on the next iteration).']);
    const wrong = program('T', [], diagram([konst('n', I32, 2), node('L', 'loop.for', {}, [frame('f0', diagram(
      [node('fb', 'feedback', { type: F64 }), konst('s', STR, 'x')], [wire('s.value', 'fb.in')]))])], [wire('n.value', 'L.count')]));
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: wrong }))).toEqual([
      'Feedback Node: it holds a number, but the wire brings text. Change its type in the Inspector.',
    ]);
  });
});

// ---- 4. Conditional and concatenating tunnels ---------------------------------------------------------------

describe('conditional and concatenating tunnels', () => {
  const evens = (mode: string, condWired = true) => program('E', [item('out', 'indicator', list(I32), [])], diagram([
    konst('n', I32, 6),
    node('L', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode }] }, [frame('f0', diagram(
      [konst('two', I32, 2), konst('zero', I32, 0), node('m', 'math.mod'), node('eq', 'cmp.eq')],
      [wire('@in.i', 'm.a'), wire('two.value', 'm.b'), wire('m.value', 'eq.a'), wire('zero.value', 'eq.b'), wire('@in.i', '@out.tun:o'),
        ...(condWired ? [wire('eq.value', '@out.cond:o')] : [])],
    ))]),
    term('out'),
  ], [wire('n.value', 'L.count'), wire('L.tun:o', 'out.value')]));

  it('a conditional tunnel keeps only the iterations whose condition is true', async () => {
    const { result, io } = await runDocs(MAIN, { [MAIN]: evens('conditional') });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual([0, 2, 4]);
  });

  it('a conditional tunnel needs its condition wired', () => {
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: evens('conditional', false) })))
      .toEqual(['For Loop: tunnel o is conditional, so its condition needs a wire inside.']);
  });

  it('a concatenating tunnel joins the inner lists end to end', async () => {
    const doc = program('C', [item('out', 'indicator', list(I32), [])], diagram([
      konst('n', I32, 3),
      node('L', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode: 'concat' }] }, [frame('f0', diagram(
        [node('b', 'arr.build', { count: 2 })], [wire('@in.i', 'b.in0'), wire('@in.i', 'b.in1'), wire('b.arr', '@out.tun:o')],
      ))]),
      term('out'),
    ], [wire('n.value', 'L.count'), wire('L.tun:o', 'out.value')]));
    const { result, io } = await runDocs(MAIN, { [MAIN]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('a concatenating tunnel refuses a value that is not a list, and in tunnels or Case tunnels cannot take the new modes', () => {
    const scalar = program('S', [item('out', 'indicator', list(I32), [])], diagram([konst('n', I32, 3),
      node('L', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode: 'concat' }] }, [frame('f0', diagram([], [wire('@in.i', '@out.tun:o')]))]),
      term('out')], [wire('n.value', 'L.count'), wire('L.tun:o', 'out.value')]));
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: scalar }))[0]).toBe('For Loop: tunnel o joins lists end to end, but the wire inside brings an integer.');
    const inTun = program('I', [], diagram([konst('a', list(I32), [1]), node('L', 'loop.for', { tunnels: [{ id: 't', dir: 'in', mode: 'conditional' }] },
      [frame('f0', diagram([], []))])], [wire('a.value', 'L.tun:t')]));
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: inTun }))).toEqual(['For Loop: tunnel t comes in, so it cannot be conditional; only tunnels out of a loop can.']);
    const caseTun = program('K', [], diagram([konst('b', BOOL, true), node('c', 'case', { tunnels: [{ id: 'o', dir: 'out', mode: 'concat' }] }, [
      frame('f0', diagram([], []), { match: ['true'] }), frame('f1', diagram([], []), { match: ['false'] })])], [wire('b.value', 'c.select')]));
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: caseTun }))).toEqual(['Case: tunnel o cannot be concatenating; only tunnels out of a loop can.']);
  });
});

// ---- 5. For Loop stop terminal ---------------------------------------------------------------------------------

describe('For Loop stop terminal', () => {
  const doc = (stopTerminal: boolean, wired = true, stopWhen?: 'true' | 'false') => program('F', [item('out', 'indicator', list(I32), [])], diagram([
    konst('n', I32, 10),
    node('L', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode: 'index' }], stopTerminal, ...(stopWhen ? { stopWhen } : {}) },
      [frame('f0', diagram([konst('three', I32, 3), node('ge', 'cmp.ge')],
        [wire('@in.i', 'ge.a'), wire('three.value', 'ge.b'), wire('@in.i', '@out.tun:o'), ...(wired ? [wire('ge.value', '@out.stop')] : [])]))]),
    term('out'),
  ], [wire('n.value', 'L.count'), wire('L.tun:o', 'out.value')]));

  it('ends the loop after the iteration where stop is true', async () => {
    const { result, io } = await runDocs(MAIN, { [MAIN]: doc(true) });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual([0, 1, 2, 3]);
  });

  it('continue if true ends it on the first false', async () => {
    const { io } = await runDocs(MAIN, { [MAIN]: doc(true, true, 'false') });
    expect(io.indicator('out')).toEqual([0]);
  });

  it('the count still bounds the loop', async () => {
    const never = program('N', [item('out', 'indicator', list(I32), [])], diagram([konst('n', I32, 4), konst('f', BOOL, false),
      node('L', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode: 'index' }, { id: 'f', dir: 'in' }], stopTerminal: true },
        [frame('f0', diagram([], [wire('@in.i', '@out.tun:o'), wire('@in.tun:f', '@out.stop')]))]), term('out')],
    [wire('n.value', 'L.count'), wire('f.value', 'L.tun:f'), wire('L.tun:o', 'out.value')]));
    expect((await runDocs(MAIN, { [MAIN]: never })).io.indicator('out')).toEqual([0, 1, 2, 3]);
  });

  it('needs a wire when turned on, and is refused when off', () => {
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: doc(true, false) }))).toEqual(['For Loop: the stop condition needs a wire.']);
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: doc(false) }))).toEqual(['For Loop: there is no output "stop" inside.']);
  });
});

// ---- 6. Case selectors -----------------------------------------------------------------------------------------

describe('Case selectors', () => {
  const caseDoc = (sel: DataType, value: unknown, frames: { match?: string[]; isDefault?: boolean; text: string }[], config: Record<string, unknown> = {}) =>
    program('C', [item('which', 'indicator', STR, '')], diagram([
      konst('s', sel, value),
      node('c', 'case', { tunnels: [{ id: 'o', dir: 'out' }], ...config }, frames.map((f, k) => ({
        id: `f${k}`, ...(f.match ? { match: f.match } : {}), ...(f.isDefault ? { isDefault: true } : {}),
        diagram: diagram([konst('t', STR, f.text)], [wire('t.value', '@out.tun:o')]),
      }))),
      term('which'),
    ], [wire('s.value', 'c.select'), wire('c.tun:o', 'which.value')]));
  const pick = async (doc: ProgramDoc) => {
    const r = await runDocs(MAIN, { [MAIN]: doc });
    expect(r.result.status).toBe('ok');
    return r.io.indicator('which');
  };
  const bad: ErrorValue = { status: true, code: 7, source: 'here' };
  const good: ErrorValue = { status: false, code: 0, source: '' };

  it('an error cluster selects the Error or the No Error frame', async () => {
    const frames = [{ match: ['Error'], text: 'err' }, { match: ['No Error'], text: 'ok' }];
    expect(await pick(caseDoc(ERR, bad, frames))).toBe('err');
    expect(await pick(caseDoc(ERR, good, frames))).toBe('ok');
    // A new Case starts with true and false frames: they work for an error too.
    expect(await pick(caseDoc(ERR, bad, [{ match: ['true'], text: 'T' }, { match: ['false'], text: 'F' }]))).toBe('T');
    // A warning (status false, code set) is No Error.
    expect(await pick(caseDoc(ERR, { status: false, code: 9, source: 'w' }, frames))).toBe('ok');
  });

  it('an error selector refuses other match text and needs both frames or a default', () => {
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: caseDoc(ERR, bad, [{ match: ['Oops'], text: 'x' }, { isDefault: true, text: 'd' }]) })))
      .toEqual(['Case: frame "Oops" matches "Oops", but the selector is an error: use Error or No Error.']);
    expect(errorsOf(compileDocs(MAIN, { [MAIN]: caseDoc(ERR, bad, [{ match: ['Error'], text: 'x' }]) })))
      .toEqual(['Case: add a default frame, or cover every value the selector can take.']);
  });

  it('integer frames take lists and ranges, with a Default frame for the rest', async () => {
    const frames = [{ match: ['1..5'], text: 'low' }, { match: ['7,9'], text: 'odd' }, { match: ['10..'], text: 'big' }, { isDefault: true, text: 'other' }];
    expect(await pick(caseDoc(I32, 3, frames))).toBe('low');
    expect(await pick(caseDoc(I32, 9, frames))).toBe('odd');
    expect(await pick(caseDoc(I32, 8, frames))).toBe('other');
    expect(await pick(caseDoc(I32, 250, frames))).toBe('big');
  });

  it('text frames match exactly, or without regard to case when ignoreCase is on', async () => {
    const frames = [{ match: ['Volt'], text: 'v' }, { isDefault: true, text: 'other' }];
    expect(await pick(caseDoc(STR, 'VOLT', frames))).toBe('other');
    expect(await pick(caseDoc(STR, 'VOLT', frames, { ignoreCase: true }))).toBe('v');
    expect(await pick(caseDoc(STR, 'volt', frames, { ignoreCase: true }))).toBe('v');
  });

  it('a packed library rebuilds case-insensitive and error matchers like the compiler', () => {
    const text = buildMatchers({ sel: STR, frames: [['Volt'], ['Amp']], ignoreCase: true } as Parameters<typeof buildMatchers>[0]);
    expect(text.map((m) => m('vOLT'))).toEqual([true, false]);
    const direct = caseMatchers(ERR, [{ id: 'a', match: ['Error'] }, { id: 'b', match: ['No Error'] }]);
    if (!direct.ok) throw new Error(direct.error);
    expect(direct.covered).toBe(true);
    expect(direct.matchers.map((m) => m(bad))).toEqual([true, false]);
  });
});

// ---- Packed libraries carry the new semantics ----------------------------------------------------------------

describe('a packed library keeps the new semantics', () => {
  it('a non-reentrant counter with a Feedback Node, a conditional tunnel and a case-insensitive Case', async () => {
    // count.lfp: n = loop passes so far across every call (Feedback Node, 4 per call), evens = the even numbers below 4
    // (conditional tunnel), kind = 'v' when the text is VOLT in any case.
    const lib = program('Count', [item('text', 'control', STR, ''), item('n', 'indicator', F64, 0), item('evens', 'indicator', list(I32), []),
      item('kind', 'indicator', STR, '')], diagram([
      konst('four', I32, 4), term('text'),
      node('L', 'loop.for', { tunnels: [{ id: 'n', dir: 'out', mode: 'last' }, { id: 'e', dir: 'out', mode: 'conditional' }] }, [frame('f0', diagram(
        [node('fb', 'feedback', { type: F64 }), node('inc', 'num.inc'), konst('two', I32, 2), konst('zero', I32, 0),
          node('m', 'math.mod'), node('eq', 'cmp.eq')],
        [wire('fb.out', 'inc.x'), wire('inc.value', 'fb.in'), wire('inc.value', '@out.tun:n'),
          wire('@in.i', 'm.a'), wire('two.value', 'm.b'), wire('m.value', 'eq.a'), wire('zero.value', 'eq.b'),
          wire('eq.value', '@out.cond:e'), wire('@in.i', '@out.tun:e')],
      ))]),
      node('c', 'case', { tunnels: [{ id: 'k', dir: 'out' }], ignoreCase: true }, [
        frame('f0', diagram([konst('t', STR, 'v')], [wire('t.value', '@out.tun:k')]), { match: ['volt'] }),
        frame('f1', diagram([konst('t', STR, '?')], [wire('t.value', '@out.tun:k')]), { isDefault: true }),
      ]),
      term('n'), term('evens'), term('kind'),
    ], [wire('four.value', 'L.count'), wire('L.tun:n', 'n.value'), wire('L.tun:e', 'evens.value'), wire('text.value', 'c.select'),
      wire('c.tun:k', 'kind.value')]), { inputs: ['text'], outputs: ['n', 'evens', 'kind'] }, { reentrancy: 'nonReentrant' });
    const bytes = buildPackedLib({ name: 'Counter', libraryVersion: '1.0.0', root: '/src/lib', programs: ['/src/lib/count.lfp'] },
      (p) => (p === '/src/lib/count.lfp' ? lib : undefined), reg);
    const main = program('Main', [item('a', 'indicator', F64, 0), item('b', 'indicator', F64, 0), item('ev', 'indicator', list(I32), []),
      item('k', 'indicator', STR, '')], diagram([
      konst('s', STR, 'VOLT'),
      node('seq', 'sequence', { tunnels: [{ id: 's', dir: 'in' }, { id: 'a', dir: 'out' }, { id: 'b', dir: 'out' }, { id: 'ev', dir: 'out' },
        { id: 'k', dir: 'out' }] }, [
        frame('f0', diagram([node('c1', 'sub', { path: 'libs/c.lfpack-lib/count.lfp' })],
          [wire('@in.tun:s', 'c1.in:text'), wire('c1.out:n', '@out.tun:a'), wire('c1.out:evens', '@out.tun:ev'), wire('c1.out:kind', '@out.tun:k')])),
        frame('f1', diagram([node('c2', 'sub', { path: 'libs/c.lfpack-lib/count.lfp' })], [wire('c2.out:n', '@out.tun:b')])),
      ]),
      term('a'), term('b'), term('ev'), term('k'),
    ], [wire('s.value', 'seq.tun:s'), wire('seq.tun:a', 'a.value'), wire('seq.tun:b', 'b.value'), wire('seq.tun:ev', 'ev.value'),
      wire('seq.tun:k', 'k.value')]));
    const files: Record<string, Uint8Array> = { '/proj/libs/c.lfpack-lib': bytes };
    const c = compile('/proj/main.lfp', (p) => (p === '/proj/main.lfp' ? main : undefined), reg, { prebuilt: packedLibResolver((p) => files[p], reg) });
    if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
    const io = memIO();
    expect((await run(c.graph, io, 'pl-lang').done).status).toBe('ok');
    expect([io.indicator('a'), io.indicator('b'), io.indicator('ev'), io.indicator('k')]).toEqual([4, 8, [0, 2], 'v']);
  });
});

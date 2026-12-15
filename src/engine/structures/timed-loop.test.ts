import { describe, expect, it } from 'vitest';
import { FakeClock } from '../clock';
import { BOOL, compileDocs, diagram, errorsOf, F64, frame, I32, item, konst, list, node, program, runDocs, term, wire } from './test-docs';

const P = '/t/timed.lfp';

/** A timed loop that stops after iteration `last`; iteration `slowAt` waits `slowMs` inside. */
function timedDoc(periodMs: number, last: number, slowAt = -1, slowMs = 0) {
  return program('Timed', [item('late', 'indicator', list(BOOL), []), item('actual', 'indicator', list(F64), []), item('n', 'indicator', I32, 0)],
    diagram([
      node('tl', 'loop.timed', { periodMs, offsetMs: 0, priority: 100, tunnels: [{ id: 'late', dir: 'out', mode: 'index' },
        { id: 'act', dir: 'out', mode: 'index' }, { id: 'n', dir: 'out', mode: 'last' }] }, [frame('f0', diagram([
        konst('last', I32, last), konst('slowAt', I32, slowAt), konst('slow', F64, slowMs), konst('zero', F64, 0),
        node('ge', 'cmp.ge'), node('eq', 'cmp.eq'), node('sel', 'cmp.select'), node('wait', 'time.wait'),
      ], [
        wire('@in.i', 'ge.a'), wire('last.value', 'ge.b'), wire('ge.value', '@out.stop'),
        wire('@in.i', 'eq.a'), wire('slowAt.value', 'eq.b'), wire('eq.value', 'sel.s'), wire('slow.value', 'sel.t'), wire('zero.value', 'sel.f'),
        wire('sel.value', 'wait.ms'),
        wire('@in.late', '@out.tun:late'), wire('@in.actualMs', '@out.tun:act'), wire('@in.i', '@out.tun:n'),
      ]))]),
      term('late'), term('actual'), term('n'),
    ], [wire('tl.tun:late', 'late.value'), wire('tl.tun:act', 'actual.value'), wire('tl.tun:n', 'n.value')]));
}

describe('loop.timed', () => {
  it('a timed loop at 10 ms runs 100 iterations in 1 s +-5% (FakeClock)', async () => {
    const clock = new FakeClock();
    const { result, io } = await runDocs(P, { [P]: timedDoc(10, 99) }, { clock, drive: () => clock.advance(5) });
    expect(result.status).toBe('ok');
    expect(io.indicator('n')).toBe(99);
    // Iteration 99 starts at 990 ms; the 100 iterations fill one second.
    expect(clock.now()).toBeGreaterThanOrEqual(950);
    expect(clock.now()).toBeLessThanOrEqual(1050);
    expect((io.indicator('late') as boolean[]).every((x) => !x)).toBe(true);
    expect((io.indicator('actual') as number[]).slice(1).every((x) => x === 10)).toBe(true);
  });

  it('skips missed periods and reports the late iteration', async () => {
    const clock = new FakeClock();
    // Iteration 2 starts at 20 and waits 25 ms: due times 30 and 40 are missed, iteration 3 runs at 50, late.
    const { result, io } = await runDocs(P, { [P]: timedDoc(10, 5, 2, 25) }, { clock, drive: () => clock.advance(5) });
    expect(result.status).toBe('ok');
    expect(io.indicator('late')).toEqual([false, false, false, true, false, false]);
    expect(io.indicator('actual')).toEqual([0, 10, 10, 30, 10, 10]);
  });

  it('needs a stop wire and a positive period', () => {
    const noStop = program('NoStop', [], diagram([node('tl', 'loop.timed', { periodMs: 10 }, [frame('f0', diagram([], []))])], []));
    expect(errorsOf(compileDocs(P, { [P]: noStop }))).toContain('Timed Loop: the stop condition needs a wire.');
    const bad = program('Bad', [], diagram([node('tl', 'loop.timed', { periodMs: 0 }, [frame('f0', diagram([konst('t', BOOL, true)], [wire('t.value', '@out.stop')]))])], []));
    expect(errorsOf(compileDocs(P, { [P]: bad }))[0]).toMatch(/^Timed Loop: bad settings: periodMs/);
  });

  it('abort ends a timed loop that waits for its next period', async () => {
    const clock = new FakeClock();
    const c = compileDocs(P, { [P]: timedDoc(1000, 1_000_000) });
    if (!c.ok) throw new Error('compile');
    const { run } = await import('../scheduler');
    const { memIO } = await import('../test-fixtures');
    const h = run(c.graph, memIO(), 'abort-timed', { clock });
    await clock.advance(2500);
    h.abort();
    expect((await h.done).status).toBe('aborted');
  });
});

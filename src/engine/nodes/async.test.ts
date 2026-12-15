import { describe, expect, it } from 'vitest';
import { FakeClock } from '../clock';
import { run } from '../scheduler';
import { memIO } from '../test-fixtures';
import { compileDocs, diagram, errorsOf, F64, I32, item, konst, node, program, runDocs, term, wire } from '../structures/test-docs';
import { jobTables } from './async';

const BOOL = { k: 'bool' } as const;

/** slow(x): waits `ms`, then y = 2x. */
const slow = program('Slow', [item('x', 'control', F64, 0), item('ms', 'control', F64, 100), item('y', 'indicator', F64, 0)],
  diagram([term('x'), term('ms'), node('wait', 'time.wait'), node('seq', 'sequence', { tunnels: [{ id: 'x', dir: 'in' }, { id: 'y', dir: 'out' }] }, [
    { id: 'f0', diagram: diagram([konst('two', F64, 2), node('mul', 'num.mul')], [wire('@in.tun:x', 'mul.a'), wire('two.value', 'mul.b'), wire('mul.value', '@out.tun:y')]) },
  ]), term('y')], [wire('ms.value', 'wait.ms'), wire('x.value', 'seq.tun:x'), wire('seq.tun:y', 'y.value')]),
  { inputs: ['x', 'ms'], outputs: ['y'] });

describe('async calls', () => {
  it('prog.start returns at once and prog.wait gets the outputs', async () => {
    const clock = new FakeClock();
    const main = program('main', [item('startedAt', 'indicator', F64, 0), item('y', 'indicator', F64, 0), item('timedOut', 'indicator', BOOL, false)],
      diagram([
        konst('x', F64, 21), konst('ms', F64, 100),
        node('start', 'prog.start', { path: 'slow.lfp' }),
        // Reads the clock once the job exists (the job reaches it through a tunnel).
        node('after', 'sequence', { tunnels: [{ id: 'j', dir: 'in' }, { id: 't', dir: 'out' }] }, [
          { id: 'f0', diagram: diagram([node('tick', 'time.tick')], [wire('tick.ms', '@out.tun:t')]) },
        ]),
        node('wait', 'prog.wait', { path: 'slow.lfp' }),
        term('startedAt'), term('y'), term('timedOut'),
      ], [
        wire('x.value', 'start.in:x'), wire('ms.value', 'start.in:ms'), wire('start.job', 'wait.job'),
        wire('start.job', 'after.tun:j'), wire('after.tun:t', 'startedAt.value'), wire('wait.out:y', 'y.value'), wire('wait.timedOut', 'timedOut.value'),
      ]));
    const files = { '/a/main.lfp': main, '/a/slow.lfp': slow };
    expect(errorsOf(compileDocs('/a/main.lfp', files))).toEqual([]);
    const { result, io } = await runDocs('/a/main.lfp', files, { clock, drive: () => clock.advance(10) });
    expect(result.status).toBe('ok');
    expect(io.indicator('startedAt')).toBe(0);   // the caller went on before the job's 100 ms wait
    expect(io.indicator('y')).toBe(42);
    expect(io.indicator('timedOut')).toBe(false);
    expect(clock.now()).toBeGreaterThanOrEqual(100);
  });

  it('prog.wait with a timeout gives timedOut and leaves the job running', async () => {
    const clock = new FakeClock();
    const main = program('main', [item('to1', 'indicator', BOOL, false), item('y', 'indicator', F64, 0)], diagram([
      konst('x', F64, 5), konst('ms', F64, 100), konst('short', I32, 30), konst('long', I32, -1),
      node('start', 'prog.start', { path: 'slow.lfp' }),
      node('w1', 'prog.wait', { path: 'slow.lfp' }), node('w2', 'prog.wait', { path: 'slow.lfp' }),
      term('to1'), term('y'),
    ], [
      wire('x.value', 'start.in:x'), wire('ms.value', 'start.in:ms'), wire('start.job', 'w1.job'), wire('short.value', 'w1.timeoutMs'),
      wire('w1.timedOut', 'to1.value'), wire('start.job', 'w2.job'), wire('long.value', 'w2.timeoutMs'), wire('w2.out:y', 'y.value'),
    ]));
    const { result, io } = await runDocs('/a/main.lfp', { '/a/main.lfp': main, '/a/slow.lfp': slow }, { clock, drive: () => clock.advance(10) });
    expect(result.status).toBe('ok');
    expect(io.indicator('to1')).toBe(true);
    expect(io.indicator('y')).toBe(10);
  });

  it('stopJob aborts one job and leaves the caller running', async () => {
    const clock = new FakeClock();
    const main = program('main', [item('was', 'indicator', BOOL, false), item('y1', 'indicator', F64, -1), item('y2', 'indicator', F64, -1),
      item('after', 'indicator', F64, 0)], diagram([
      konst('x1', F64, 1), konst('x2', F64, 2), konst('long', F64, 10_000), konst('short', F64, 50),
      node('s1', 'prog.start', { path: 'slow.lfp' }), node('s2', 'prog.start', { path: 'slow.lfp' }),
      node('stop', 'prog.stopJob'),
      node('w1', 'prog.wait', { path: 'slow.lfp' }), node('w2', 'prog.wait', { path: 'slow.lfp' }),
      node('seq', 'sequence', { tunnels: [{ id: 'a', dir: 'in' }, { id: 'b', dir: 'in' }, { id: 'o', dir: 'out' }] }, [
        { id: 'f0', diagram: diagram([node('add', 'num.add')], [wire('@in.tun:a', 'add.a'), wire('@in.tun:b', 'add.b'), wire('add.value', '@out.tun:o')]) },
      ]),
      term('was'), term('y1'), term('y2'), term('after'),
    ], [
      wire('x1.value', 's1.in:x'), wire('long.value', 's1.in:ms'), wire('x2.value', 's2.in:x'), wire('short.value', 's2.in:ms'),
      wire('s1.job', 'stop.job'), wire('stop.stopped', 'was.value'),
      wire('s1.job', 'w1.job'), wire('s2.job', 'w2.job'), wire('w1.out:y', 'y1.value'), wire('w2.out:y', 'y2.value'),
      wire('w1.out:y', 'seq.tun:a'), wire('w2.out:y', 'seq.tun:b'), wire('seq.tun:o', 'after.value'),
    ]));
    const { result, io } = await runDocs('/a/main.lfp', { '/a/main.lfp': main, '/a/slow.lfp': slow }, { clock, drive: () => clock.advance(10) });
    expect(result.status).toBe('ok');
    expect(io.indicator('was')).toBe(true);
    expect(io.indicator('y1')).toBe(0);     // stopped: default outputs
    expect(io.indicator('y2')).toBe(4);     // the other job finished normally
    expect(io.indicator('after')).toBe(4);  // and the caller kept going
    expect(clock.now()).toBeLessThan(10_000);
  });

  it('jobs end when the run ends', async () => {
    const clock = new FakeClock();
    const main = program('main', [], diagram([
      konst('x', F64, 1), konst('ms', F64, 1_000_000), node('start', 'prog.start', { path: 'slow.lfp' }),
    ], [wire('x.value', 'start.in:x'), wire('ms.value', 'start.in:ms')]));
    const c = compileDocs('/a/main.lfp', { '/a/main.lfp': main, '/a/slow.lfp': slow });
    if (!c.ok) throw new Error('compile');
    const tables = jobTables();
    const h = run(c.graph, memIO(), 'jobs-end', { clock });
    expect((await h.done).status).toBe('ok');
    await clock.advance(1);
    expect(clock.pending()).toBe(0);   // the job's 1000 s wait was cancelled
    expect(jobTables()).toBe(tables);
  });

  it('checks the target, the job wire and the program', () => {
    const other = program('Other', [item('z', 'indicator', F64, 0)], diagram([term('z')], []), { inputs: [], outputs: ['z'] });
    const main = program('main', [], diagram([
      node('start', 'prog.start', { path: 'nope.lfp' }), node('wait', 'prog.wait', { path: 'other.lfp' }),
    ], []));
    expect(errorsOf(compileDocs('/a/main.lfp', { '/a/main.lfp': main, '/a/other.lfp': other }))).toEqual([
      'Start Program: the program /a/nope.lfp was not found.',
      'Wait for Other: input job needs a wire.',
    ]);
  });

  it('a job that fails fails the wait with its message', async () => {
    // The job itself waits on a job that does not exist, which fails it.
    const bad = program('Bad', [item('y', 'indicator', F64, 0)], diagram([
      konst('none', { k: 'job' }, ''), node('inner', 'prog.wait', { path: 'slow.lfp' }), term('y'),
    ], [wire('none.value', 'inner.job'), wire('inner.out:y', 'y.value')]), { inputs: [], outputs: ['y'] });
    const main = program('main', [], diagram([node('start', 'prog.start', { path: 'bad.lfp' }), node('wait', 'prog.wait', { path: 'bad.lfp' })],
      [wire('start.job', 'wait.job')]));
    const { result } = await runDocs('/a/main.lfp', { '/a/main.lfp': main, '/a/bad.lfp': bad, '/a/slow.lfp': slow });
    expect(result.status).toBe('error');
    expect(result.error?.message).toBe('Wait for Bad: the started program Bad failed: Wait for Slow: the job input has no job. Wire it from Start Program.');
    expect(result.error?.nodeId).toBe('wait');
  });
});

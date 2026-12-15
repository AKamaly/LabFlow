import { describe, expect, it } from 'vitest';
import { compile } from './compile';
import { run } from './scheduler';
import { FakeClock } from './clock';
import type { ProgramDoc } from '../shared/model/types';
import { F64, ProgramBuilder, fakeRegistry, memIO } from './test-fixtures';

const reg = fakeRegistry();
const ROOT = '/p/main.lfp';

function graph(docs: Record<string, ProgramDoc>) {
  const r = compile(ROOT, (p) => docs[p], reg);
  if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('\n'));
  return r.graph;
}

/** child: y = 2x, optionally after waiting `ms`. */
function doubler(ms = 0): ProgramDoc {
  const b = new ProgramBuilder('Double').control('x', F64, 0).indicator('y').const('two', F64, 2).node('mul', 'num.mul');
  if (ms > 0) {
    b.const('ms', F64, ms).node('wait', 'time.wait').wire('ms.value', 'wait.ms').wire('x.value', 'wait.pass').wire('wait.pass', 'mul.a');
  } else {
    b.wire('x.value', 'mul.a');
  }
  return b.wire('two.value', 'mul.b').wire('mul.result', 'y.value').connector(['x'], ['y']).doc;
}

describe('subprogram calls', () => {
  it('a sub that doubles its input returns 2x', async () => {
    const main = new ProgramBuilder('Main').control('a', F64, 21).node('s1', 'sub', { path: 'lib/double.lfp' }).indicator('out')
      .wire('a.value', 's1.in:x').wire('s1.out:y', 'out.value').doc;
    const io = memIO();
    const res = await run(graph({ [ROOT]: main, '/p/lib/double.lfp': doubler() }), io, 'r1').done;
    expect(res.status).toBe('ok');
    expect(io.indicator('out', ROOT)).toBe(42);
    expect(io.events).toContainEqual({ t: 'indicator', program: '/p/lib/double.lfp', callPath: '/s1', itemId: 'y', value: 42 });
  });

  it('two parallel calls keep separate state', async () => {
    const main = new ProgramBuilder('Main').const('a', F64, 3).const('b', F64, 5)
      .node('s1', 'sub', { path: 'double.lfp' }).node('s2', 'sub', { path: 'double.lfp' }).indicator('o1').indicator('o2')
      .wire('a.value', 's1.in:x').wire('b.value', 's2.in:x').wire('s1.out:y', 'o1.value').wire('s2.out:y', 'o2.value').doc;
    const clock = new FakeClock();
    const io = memIO();
    // Reentrant (one instance per call site): the two calls overlap. A new program is non-reentrant, so say so here.
    const h = run(graph({ [ROOT]: main, '/p/double.lfp': { ...doubler(50), reentrancy: 'preallocated' } }), io, 'r1', { clock });
    await clock.advance(50);
    expect(await h.done).toMatchObject({ status: 'ok', durationMs: 50 });
    expect(io.indicator('o1', ROOT)).toBe(6);
    expect(io.indicator('o2', ROOT)).toBe(10);
  });

  it('an unwired input uses the child saved value', async () => {
    const child = doubler();
    child.panel.items.find((i) => i.id === 'x')!.value = 8;
    const main = new ProgramBuilder('Main').node('s1', 'sub', { path: 'double.lfp' }).indicator('out').wire('s1.out:y', 'out.value').doc;
    const io = memIO();
    await run(graph({ [ROOT]: main, '/p/double.lfp': child }), io, 'r1').done;
    expect(io.indicator('out', ROOT)).toBe(16);
  });

  it('nested calls build the call path and report errors in the child', async () => {
    const leaf = new ProgramBuilder('Leaf').node('bad', 'test.throw').connector([], []).doc;
    const mid = new ProgramBuilder('Mid').node('inner', 'sub', { path: 'leaf.lfp' }).connector([], []).doc;
    const main = new ProgramBuilder('Main').node('outer', 'sub', { path: 'mid.lfp' }).doc;
    const res = await run(graph({ [ROOT]: main, '/p/mid.lfp': mid, '/p/leaf.lfp': leaf }), memIO(), 'r1').done;
    expect(res).toMatchObject({ status: 'error', error: { program: '/p/leaf.lfp', nodeId: 'bad', message: 'boom' } });
  });
});

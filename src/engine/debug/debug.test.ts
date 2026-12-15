// Highlight Flow, probes, breakpoints and stepping, driven through real compiled programs.
import { describe, expect, it } from 'vitest';
import { compile } from '../compile';
import { run } from '../scheduler';
import { FakeClock } from '../clock';
import type { EngineEvent, ExecGraph, RunEvent } from '../contracts';
import type { NodeDef } from '../registry';
import { createEngineServer } from '../server';
import type { ProgramDoc } from '../../shared/model/types';
import { F64, ProgramBuilder, fakeRegistry, memIO, within, type MemIO } from '../test-fixtures';
import { createDebugController, debugId, type DebugConfig } from './index';

const reg = fakeRegistry();
const ROOT = '/p/main.lfp';
const CHILD = '/p/lib/double.lfp';

function graphOf(docs: Record<string, ProgramDoc>): ExecGraph {
  const r = compile(ROOT, (p) => docs[p], reg);
  if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('\n'));
  return r.graph;
}

const cfg = (c: Partial<DebugConfig> = {}): DebugConfig => ({ highlightMs: 0, breakpoints: [], probes: [], ...c });

/** a -> n1 -> n2 -> o, and a -> p1 -> q (a parallel branch placed lower, so it fires after n1). */
function chain(): ProgramDoc {
  return new ProgramBuilder('Main')
    .control('a', F64, 1, { y: 0 })
    .node('n1', 'num.inc', {}, 100, 0).node('n2', 'num.inc', {}, 200, 0).indicator('o', F64, { x: 300, y: 0 })
    .node('p1', 'num.inc', {}, 100, 100).indicator('q', F64, { x: 200, y: 100 })
    .wire('a.value', 'n1.x', 'w1').wire('n1.result', 'n2.x', 'w2').wire('n2.result', 'o.value', 'w3')
    .wire('a.value', 'p1.x', 'w4').wire('p1.result', 'q.value', 'w5').doc;
}

/** child: y = 2x. */
function doubler(): ProgramDoc {
  return new ProgramBuilder('Double').control('x', F64, 0, { y: 0 }).const('two', F64, 2, 0, 50).node('mul', 'num.mul', {}, 100, 0)
    .indicator('y', F64, { x: 200, y: 0 })
    .wire('x.value', 'mul.a').wire('two.value', 'mul.b').wire('mul.result', 'y.value').connector(['x'], ['y']).doc;
}

/** a -> s1 (doubler) -> o */
function withSub(): Record<string, ProgramDoc> {
  const main = new ProgramBuilder('Main').control('a', F64, 21, { y: 0 }).node('s1', 'sub', { path: 'lib/double.lfp' }, 100, 0)
    .indicator('o', F64, { x: 200, y: 0 }).wire('a.value', 's1.in:x').wire('s1.out:y', 'o.value').doc;
  return { [ROOT]: main, [CHILD]: doubler() };
}

interface Session { io: MemIO; done: Promise<unknown>; ctl: ReturnType<typeof createDebugController> }

function start(docs: Record<string, ProgramDoc>, c: DebugConfig, clock?: FakeClock): Session {
  const io = memIO();
  const ctl = createDebugController(c, (e) => io.emit(e));
  const h = run(graphOf(docs), io, 'r1', { debug: ctl, clock });
  return { io, done: h.done, ctl };
}

const paused = (events: RunEvent[]) => events.filter((e): e is Extract<RunEvent, { t: 'paused' }> => e.t === 'paused');
const done = (events: RunEvent[]) =>
  events.flatMap((e) => (e.t === 'node' && e.phase === 'done' ? [`${e.program === ROOT ? '' : 'child:'}${e.nodeId}`] : []));
const started = (events: RunEvent[]) =>
  events.flatMap((e) => (e.t === 'node' && e.phase === 'start' ? [`${e.program === ROOT ? '' : 'child:'}${e.nodeId}`] : []));

/** Waits until the run has posted its n-th paused event, then lets every other runnable branch settle. */
async function pausedCount(io: MemIO, n: number): Promise<Extract<RunEvent, { t: 'paused' }>> {
  await within(1000, (async () => {
    while (paused(io.events).length < n) await new Promise((r) => setTimeout(r, 1));
  })());
  await new Promise((r) => setTimeout(r, 5));
  return paused(io.events)[n - 1];
}

describe('debug ids', () => {
  it('are <program>#<path>/<id>', () => {
    expect(debugId(ROOT, '', 'n1')).toBe('/p/main.lfp#/n1');
    expect(debugId(ROOT, 'L/f0', 'w9')).toBe('/p/main.lfp#L/f0/w9');
  });
});

describe('DebugController on a real compiled program', () => {
  it('pauses before a breakpointed node and resumes', async () => {
    const s = start({ [ROOT]: chain() }, cfg({ breakpoints: [debugId(ROOT, '', 'n2')] }));
    const p = await pausedCount(s.io, 1);
    expect(p).toEqual({ t: 'paused', program: ROOT, path: '', nodeId: 'n2' });
    expect(done(s.io.events)).toContain('n1');
    expect(started(s.io.events)).not.toContain('n2');
    expect(s.io.indicator('o')).toBeUndefined();
    s.ctl.resume();
    expect(await within(1000, s.done)).toMatchObject({ status: 'ok' });
    expect(s.io.indicator('o')).toBe(3);
    expect(s.io.indicator('q')).toBe(2);
    expect(paused(s.io.events)).toHaveLength(1);
  });

  it('step over runs the announced node, lets parallel ready nodes run (I9), then pauses at the next node', async () => {
    const s = start({ [ROOT]: chain() }, cfg({ breakpoints: [debugId(ROOT, '', 'a')] }));
    expect(await pausedCount(s.io, 1)).toMatchObject({ nodeId: 'a' });
    expect(done(s.io.events)).toEqual([]);

    s.ctl.step('over');
    expect(await pausedCount(s.io, 2)).toMatchObject({ nodeId: 'n1' });
    expect(done(s.io.events)).toEqual(['a']);

    s.ctl.step('over');   // n1 and p1 were both ready: n1 is stepped, p1 is not held back (I9)
    expect(await pausedCount(s.io, 3)).toMatchObject({ nodeId: 'n2' });
    expect(done(s.io.events)).toEqual(['a', 'n1', 'p1']);

    s.ctl.resume();
    expect(await within(1000, s.done)).toMatchObject({ status: 'ok' });
    expect(s.io.indicator('o')).toBe(3);
  });

  it('step over a subprogram runs the whole call, then pauses in the caller', async () => {
    const s = start(withSub(), cfg({ breakpoints: [debugId(ROOT, '', 's1')] }));
    expect(await pausedCount(s.io, 1)).toMatchObject({ program: ROOT, nodeId: 's1' });
    s.ctl.step('over');
    expect(await pausedCount(s.io, 2)).toEqual({ t: 'paused', program: ROOT, path: '', nodeId: 'o' });
    expect(done(s.io.events)).toEqual(expect.arrayContaining(['child:x', 'child:two', 'child:mul', 'child:y', 's1']));
    s.ctl.resume();
    await within(1000, s.done);
    expect(s.io.indicator('o', ROOT)).toBe(42);
  });

  it('step into a subprogram pauses at its first node; step out returns to the caller', async () => {
    const s = start(withSub(), cfg({ breakpoints: [debugId(ROOT, '', 's1')] }));
    await pausedCount(s.io, 1);
    s.ctl.step('into');
    const inside = await pausedCount(s.io, 2);
    expect(inside.program).toBe(CHILD);
    expect(inside.path).toBe('');
    expect(done(s.io.events).filter((d) => d.startsWith('child:'))).toEqual([]);

    s.ctl.step('over');   // one node inside the child (its parallel constant may run too, I9)
    const next = await pausedCount(s.io, 3);
    expect(next.program).toBe(CHILD);
    expect(done(s.io.events).filter((d) => d.startsWith('child:'))).toContain(`child:${inside.nodeId}`);
    expect(done(s.io.events)).not.toContain(`child:${next.nodeId}`);

    s.ctl.step('out');    // finish the call, pause at the caller's next node
    expect(await pausedCount(s.io, 4)).toEqual({ t: 'paused', program: ROOT, path: '', nodeId: 'o' });
    expect(done(s.io.events)).toContain('s1');
    s.ctl.resume();
    expect(await within(1000, s.done)).toMatchObject({ status: 'ok' });
    expect(s.io.indicator('o', ROOT)).toBe(42);
  });

  it('step into a For loop pauses inside its frame; step over the loop runs every iteration', async () => {
    const loop = () => new ProgramBuilder('Main').const('n', F64, 3, 0, 0)
      .struct('L', 'loop.for', { shifts: [{ id: 's', type: F64 }] }, [
        (f) => f.node('inc', 'num.inc').wire('@in.sr:s', 'inc.x', 'wi').wire('inc.result', '@out.sr:s', 'wo'),
      ], [], 100, 0)
      .const('z', F64, 0, 0, 100).indicator('out', F64, { x: 300, y: 0 })
      .wire('n.value', 'L.count').wire('z.value', 'L.sr:s').wire('L.sr:s', 'out.value').doc;

    const into = start({ [ROOT]: loop() }, cfg({ breakpoints: [debugId(ROOT, '', 'L')] }));
    expect(await pausedCount(into.io, 1)).toMatchObject({ nodeId: 'L' });
    into.ctl.step('into');
    expect(await pausedCount(into.io, 2)).toEqual({ t: 'paused', program: ROOT, path: 'L/f0', nodeId: 'inc' });
    into.ctl.step('out');
    expect(await pausedCount(into.io, 3)).toMatchObject({ path: '', nodeId: 'out' });
    expect(done(into.io.events).filter((d) => d === 'inc')).toHaveLength(3);
    into.ctl.resume();
    await within(1000, into.done);
    expect(into.io.indicator('out')).toBe(3);

    const over = start({ [ROOT]: loop() }, cfg({ breakpoints: [debugId(ROOT, '', 'L')] }));
    await pausedCount(over.io, 1);
    over.ctl.step('over');
    expect(await pausedCount(over.io, 2)).toMatchObject({ path: '', nodeId: 'out' });
    expect(done(over.io.events).filter((d) => d === 'inc')).toHaveLength(3);
    over.ctl.resume();
    await within(1000, over.done);
  });

  it('a breakpoint inside a stepped-over node still stops there', async () => {
    const s = start(withSub(), cfg({ breakpoints: [debugId(ROOT, '', 's1'), debugId(CHILD, '', 'mul')] }));
    await pausedCount(s.io, 1);
    s.ctl.step('over');
    expect(await pausedCount(s.io, 2)).toMatchObject({ program: CHILD, nodeId: 'mul' });
    s.ctl.resume();
    expect(await within(1000, s.done)).toMatchObject({ status: 'ok' });
  });

  it('emits wire values only for probed wires', async () => {
    const clock = new FakeClock();
    const s = start({ [ROOT]: chain() }, cfg({ probes: [debugId(ROOT, '', 'w2')] }), clock);
    // No clock.advance: probes add no delay, so the run finishes on its own.
    expect(await within(1000, s.done)).toMatchObject({ status: 'ok', durationMs: 0 });
    expect(s.io.events.filter((e) => e.t === 'wire')).toEqual([{ t: 'wire', program: ROOT, path: '', wireId: 'w2', value: 2 }]);
    expect(paused(s.io.events)).toEqual([]);
  });

  it('a probe inside a loop frame reports every iteration', async () => {
    const doc = new ProgramBuilder('Main').const('n', F64, 3)
      .struct('L', 'loop.for', { tunnels: [{ id: 'o', dir: 'out', mode: 'index' }] }, [
        (f) => f.node('inc', 'num.inc').wire('@in.i', 'inc.x', 'wi').wire('inc.result', '@out.tun:o', 'wo'),
      ]).indicator('out', { k: 'array', of: F64 }).wire('n.value', 'L.count').wire('L.tun:o', 'out.value').doc;
    const s = start({ [ROOT]: doc }, cfg({ probes: [debugId(ROOT, 'L/f0', 'wo')] }));
    await within(1000, s.done);
    expect(s.io.events.filter((e) => e.t === 'wire').map((e) => (e as { value: unknown }).value)).toEqual([1, 2, 3]);
  });

  it('highlight waits highlightMs between nodes (FakeClock)', async () => {
    const doc = new ProgramBuilder('Main').control('a', F64, 1).node('n1', 'num.inc', {}, 100).indicator('o', F64, { x: 200 })
      .wire('a.value', 'n1.x', 'w1').wire('n1.result', 'o.value', 'w2').doc;
    const clock = new FakeClock();
    const s = start({ [ROOT]: doc }, cfg({ highlightMs: 100 }), clock);
    let finished = false;
    void s.done.then(() => (finished = true));

    await clock.advance(0);
    expect(started(s.io.events)).toEqual(['a']);
    expect(done(s.io.events)).toEqual([]);   // a node holds its outputs for highlightMs
    await clock.advance(99);
    expect(started(s.io.events)).toEqual(['a']);
    await clock.advance(1);
    expect(done(s.io.events)).toEqual(['a']);
    expect(started(s.io.events)).toEqual(['a', 'n1']);
    await clock.advance(100);
    expect(done(s.io.events)).toEqual(['a', 'n1']);
    expect(started(s.io.events)).toEqual(['a', 'n1', 'o']);
    expect(finished).toBe(false);
    await clock.advance(100);
    expect(await s.done).toMatchObject({ status: 'ok', durationMs: 300 });
    // Highlight emits every wire value, not only probed ones.
    expect(s.io.events.filter((e) => e.t === 'wire').map((e) => (e as { wireId: string }).wireId)).toEqual(['w1', 'w2']);
  });

  it('highlight paces a chain even when parallel producers finish together', async () => {
    // a and b feed mul at the same moment; mul -> inc -> o must still take one highlight step each.
    const doc = new ProgramBuilder('Main').control('a', F64, 2, { y: 0 }).const('b', F64, 3, 0, 100).node('mul', 'num.mul', {}, 100, 0)
      .node('inc', 'num.inc', {}, 200, 0).indicator('o', F64, { x: 300, y: 0 })
      .wire('a.value', 'mul.a').wire('b.value', 'mul.b').wire('mul.result', 'inc.x').wire('inc.result', 'o.value').doc;
    const clock = new FakeClock();
    const s = start({ [ROOT]: doc }, cfg({ highlightMs: 100 }), clock);
    await clock.advance(100);
    expect(started(s.io.events)).toContain('mul');
    expect(started(s.io.events)).not.toContain('inc');
    await clock.advance(100);
    expect(started(s.io.events)).toContain('inc');
    expect(started(s.io.events)).not.toContain('o');
    await clock.advance(200);
    expect(await s.done).toMatchObject({ status: 'ok', durationMs: 400 });
    expect(s.io.indicator('o')).toBe(7);
  });

  it('pause stops at the next node to start, even while an async node is running', async () => {
    const doc = new ProgramBuilder('Main').const('ms', F64, 50).node('w', 'time.wait', {}, 100).node('n', 'num.inc', {}, 200)
      .indicator('o', F64, { x: 300 }).wire('ms.value', 'w.ms').wire('ms.value', 'w.pass').wire('w.pass', 'n.x').wire('n.result', 'o.value').doc;
    const clock = new FakeClock();
    const s = start({ [ROOT]: doc }, cfg(), clock);
    await clock.advance(10);
    expect(started(s.io.events)).toContain('w');
    s.ctl.pause();
    expect(paused(s.io.events)).toEqual([]);
    await clock.advance(40);
    expect(await pausedCount(s.io, 1)).toMatchObject({ nodeId: 'n' });
    s.ctl.resume();
    expect(await within(1000, s.done)).toMatchObject({ status: 'ok' });
    expect(s.io.indicator('o')).toBe(51);
  });

  it('startPaused stops before the first node; step from there walks the program', async () => {
    const s = start({ [ROOT]: chain() }, { ...cfg(), startPaused: true });
    expect(await pausedCount(s.io, 1)).toMatchObject({ nodeId: 'a' });
    s.ctl.step('into');
    expect(await pausedCount(s.io, 2)).toMatchObject({ nodeId: 'n1' });
    s.ctl.resume();
    expect(await within(1000, s.done)).toMatchObject({ status: 'ok' });
  });

  it('breakpoints and probes can change mid-run, and abort releases a paused run', async () => {
    const s = start({ [ROOT]: chain() }, cfg({ breakpoints: [debugId(ROOT, '', 'n1')] }));
    await pausedCount(s.io, 1);
    s.ctl.breakpoints = new Set([debugId(ROOT, '', 'o')]);
    s.ctl.probes = new Set([debugId(ROOT, '', 'w3')]);
    s.ctl.resume();
    expect(await pausedCount(s.io, 2)).toMatchObject({ nodeId: 'o' });
    expect(s.io.events.filter((e) => e.t === 'wire').map((e) => (e as { wireId: string }).wireId)).toEqual(['w3']);

    const io = memIO();
    const ctl = createDebugController(cfg({ breakpoints: [debugId(ROOT, '', 'n2')] }), (e) => io.emit(e));
    const h = run(graphOf({ [ROOT]: chain() }), io, 'r2', { debug: ctl });
    await pausedCount(io, 1);
    h.abort();
    expect(await within(1000, h.done)).toMatchObject({ status: 'aborted' });
  });
});

describe('engine server with createDebug', () => {
  it('posts paused, steps, resumes and finishes; setDebug changes breakpoints mid-run', async () => {
    const events: EngineEvent[] = [];
    const s = createEngineServer((e) => events.push(e), { registry: reg, createDebug: createDebugController });
    const until = async (pred: (e: EngineEvent) => boolean, n = 1) =>
      within(1000, (async () => {
        while (events.filter(pred).length < n) await new Promise((r) => setTimeout(r, 1));
        return events.filter(pred)[n - 1];
      })());
    s.handle({ t: 'run', runId: 'r1', root: ROOT, docs: { [ROOT]: chain() }, controls: { [ROOT]: { a: 5 } }, aliases: {},
      debug: { highlightMs: 0, breakpoints: [debugId(ROOT, '', 'n1')], probes: [debugId(ROOT, '', 'w2')] } });
    expect(await until((e) => e.t === 'paused')).toEqual({ runId: 'r1', t: 'paused', program: ROOT, path: '', nodeId: 'n1' });
    s.handle({ t: 'step', runId: 'r1', kind: 'over' });
    expect(await until((e) => e.t === 'paused', 2)).toMatchObject({ nodeId: 'n2' });   // p1 ran meanwhile (I9)
    expect(events).toContainEqual({ runId: 'r1', t: 'wire', program: ROOT, path: '', wireId: 'w2', value: 6 });
    s.handle({ t: 'setDebug', runId: 'r1', breakpoints: [debugId(ROOT, '', 'o')] });
    s.handle({ t: 'resume', runId: 'r1' });
    expect(await until((e) => e.t === 'paused', 3)).toMatchObject({ nodeId: 'o' });
    s.handle({ t: 'resume', runId: 'r1' });
    const fin = await until((e) => e.t === 'finished') as Extract<EngineEvent, { t: 'finished' }>;
    expect(fin.result.status).toBe('ok');
    expect(fin.indicators[ROOT]).toMatchObject({ o: 7, q: 6 });
    // highlightMs 0: the server drops node events (only Highlight Flow draws them; shellint2 coalescing).
    expect(events.some((e) => e.t === 'node')).toBe(false);
  });
});

describe('Step Over with a producer in a parallel branch (I9)', () => {
  /** take waits until give has run: a consumer and its producer on parallel branches. */
  function handoff() {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const take: NodeDef = { kind: 'test.take', title: 'Take', category: 'Dialogs', aliases: [], glyph: 'T', effects: 'io', doc: 'Waits for give.',
      inputs: [{ id: 'x', label: 'x', type: F64 }], outputs: [{ id: 'result', label: 'result', type: F64 }],
      evaluate: async (i) => { await gate; return { result: (i['x'] as number) + 100 }; } };
    const give: NodeDef = { kind: 'test.give', title: 'Give', category: 'Dialogs', aliases: [], glyph: 'G', effects: 'io', doc: 'Lets take go.',
      inputs: [{ id: 'x', label: 'x', type: F64 }], outputs: [{ id: 'result', label: 'result', type: F64 }],
      evaluate: (i) => { open(); return { result: i['x'] as number }; } };
    const doc = new ProgramBuilder('Main').control('a', F64, 1, { y: 0 })
      .node('take', 'test.take', {}, 100, 0).indicator('o', F64, { x: 200, y: 0 })
      .node('give', 'test.give', {}, 100, 100).indicator('q', F64, { x: 200, y: 100 })
      .wire('a.value', 'take.x').wire('take.result', 'o.value').wire('a.value', 'give.x').wire('give.result', 'q.value').doc;
    const r = compile(ROOT, () => doc, fakeRegistry([take, give]));
    if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('\n'));
    return r.graph;
  }

  it('stepping over the consumer lets the producer run, so the step finishes and pauses again', async () => {
    const io = memIO();
    const ctl = createDebugController(cfg({ breakpoints: [debugId(ROOT, '', 'take')] }), (e) => io.emit(e));
    const h = run(handoff(), io, 'r1', { debug: ctl });
    expect(await pausedCount(io, 1)).toMatchObject({ nodeId: 'take' });
    ctl.step('over');   // before I9: give stayed queued, take waited for it forever, no second pause
    const next = await pausedCount(io, 2);
    expect(['o', 'q']).toContain(next.nodeId);
    expect(done(io.events)).toEqual(expect.arrayContaining(['take', 'give']));
    ctl.resume();
    expect(await within(1000, h.done)).toMatchObject({ status: 'ok' });
    expect(io.indicator('o')).toBe(101);
  });

  it('a breakpoint in the parallel branch still stops while a step runs', async () => {
    const io = memIO();
    const ctl = createDebugController(cfg({ breakpoints: [debugId(ROOT, '', 'take'), debugId(ROOT, '', 'q')] }), (e) => io.emit(e));
    const h = run(handoff(), io, 'r1', { debug: ctl });
    await pausedCount(io, 1);
    ctl.step('over');
    expect(await pausedCount(io, 2)).toMatchObject({ nodeId: 'q' });
    ctl.resume();
    expect(await within(1000, h.done)).toMatchObject({ status: 'ok' });
  });
});

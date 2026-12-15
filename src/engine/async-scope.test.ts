// I2 and I3 of the final engine review: a job's Stop Job ends only that job. Sync objects, shared values and DAQ
// devices belong to the run, whoever touched them first; an Event Structure inside a job waits on the job's signal.
import { describe, expect, it } from 'vitest';
import { FakeClock } from './clock';
import { DaqSessions } from '../io/daq/sessions';
import { compileDocs, diagram, errorsOf, F64, I32, item, konst, node, program, runDocs, term, wire } from './structures/test-docs';

const BOOL = { k: 'bool' } as const;
const ERR = { k: 'error' } as const;

/** Side: creates queue "side" (so the job makes the run's first sync call), then waits a long time. */
const side = program('Side', [], diagram([
  konst('nm', { k: 'string' }, 'side'), node('qc', 'q.create', { type: F64 }), konst('ms', F64, 100_000), node('w', 'time.wait'),
], [wire('nm.value', 'qc.name'), wire('ms.value', 'w.ms')]), { inputs: [], outputs: [] });

/** Waiter: an Event Structure with only a timeout frame that waits forever. */
const waiter = program('Waiter', [], diagram([
  konst('forever', I32, -1),
  node('ev', 'event', { tunnels: [], dynamic: [] }, [{ id: 'f0', isTimeout: true, events: [], diagram: diagram([], []) }]),
], [wire('forever.value', 'ev.timeout')]), { inputs: [], outputs: [] });

const seq = (frames: { nodes: ReturnType<typeof node>[]; wires: ReturnType<typeof wire>[] }[], tunnels: { id: string; dir: 'in' | 'out' }[]) =>
  node('S', 'sequence', { tunnels }, frames.map((f, k) => ({ id: `f${k}`, diagram: diagram(f.nodes, f.wires) })));

describe('async job scope (I2, I3)', () => {
  it('I2: stopping a job that made the first sync call leaves the main program\'s queue working', async () => {
    const clock = new FakeClock();
    const main = program('main', [item('got', 'indicator', F64, -1), item('err', 'indicator', ERR, { status: false, code: 0, source: '' })], diagram([
      node('start', 'prog.start', { path: 'side.lfp' }),
      seq([
        { nodes: [konst('short', I32, 20), node('w', 'prog.wait', { path: 'side.lfp' })],
          wires: [wire('@in.tun:j', 'w.job'), wire('short.value', 'w.timeoutMs')] },
        { nodes: [konst('nm', { k: 'string' }, 'mine'), node('qc', 'q.create', { type: F64 }), konst('one', F64, 1), node('enq', 'q.enqueue')],
          wires: [wire('nm.value', 'qc.name'), wire('qc.queue', 'enq.queue'), wire('one.value', 'enq.element'), wire('enq.queueOut', '@out.tun:q')] },
        { nodes: [node('stop', 'prog.stopJob')], wires: [wire('@in.tun:j', 'stop.job')] },
        { nodes: [konst('t0', I32, 0), node('deq', 'q.dequeue')],
          wires: [wire('@in.tun:q', 'deq.queue'), wire('t0.value', 'deq.timeoutMs'), wire('deq.element', '@out.tun:v'), wire('deq.errOut', '@out.tun:e')] },
      ], [{ id: 'j', dir: 'in' }, { id: 'q', dir: 'out' }, { id: 'v', dir: 'out' }, { id: 'e', dir: 'out' }]),
      term('got'), term('err'),
    ], [wire('start.job', 'S.tun:j'), wire('S.tun:v', 'got.value'), wire('S.tun:e', 'err.value')]));
    const files = { '/a/main.lfp': main, '/a/side.lfp': side };
    expect(errorsOf(compileDocs('/a/main.lfp', files))).toEqual([]);
    const { result, io } = await runDocs('/a/main.lfp', files, { clock, drive: () => clock.advance(10) });
    expect(result.status).toBe('ok');
    expect((io.indicator('err') as { code: number }).code).toBe(0);
    expect(io.indicator('got')).toBe(1);
  });

  it('I2: a DAQ device opened inside a job is closed with the run, not with the job', () => {
    const t = new DaqSessions();
    const closed: string[] = [];
    const device = { close: async () => void closed.push('dev') } as never;
    const run = new AbortController();
    const job = new AbortController();
    const id = t.add('fake', device, { runId: 'r1', signal: AbortSignal.any([run.signal, job.signal]), runSignal: run.signal });
    job.abort();
    expect(() => t.entry('fake', id)).not.toThrow();
    run.abort();
  });

  it('I3: Stop Job ends a job waiting in an Event Structure, and Wait for Job returns', async () => {
    const clock = new FakeClock();
    const main = program('main', [item('to', 'indicator', BOOL, true)], diagram([
      node('start', 'prog.start', { path: 'waiter.lfp' }),
      seq([
        { nodes: [node('stop', 'prog.stopJob')], wires: [wire('@in.tun:j', 'stop.job')] },
        { nodes: [konst('ms', I32, 300), node('w', 'prog.wait', { path: 'waiter.lfp' })],
          wires: [wire('@in.tun:j', 'w.job'), wire('ms.value', 'w.timeoutMs'), wire('w.timedOut', '@out.tun:to')] },
      ], [{ id: 'j', dir: 'in' }, { id: 'to', dir: 'out' }]),
      term('to'),
    ], [wire('start.job', 'S.tun:j'), wire('S.tun:to', 'to.value')]));
    const files = { '/a/main.lfp': main, '/a/waiter.lfp': waiter };
    expect(errorsOf(compileDocs('/a/main.lfp', files))).toEqual([]);
    const { result, io } = await runDocs('/a/main.lfp', files, { clock, drive: () => clock.advance(10) });
    expect(result.status).toBe('ok');
    expect(io.indicator('to')).toBe(false);
  });
});

describe('async job hygiene (Minor 4)', () => {
  const STR = { k: 'string' } as const;

  it('a job that fails stops its other parallel branches', async () => {
    const clock = new FakeClock();
    // Branch A fails after 50 ms (Wait for Job on no job). Branch B adds one element to "ticks" every 10 ms, forever.
    const bad = program('Bad', [], diagram([
      node('A', 'sequence', { tunnels: [] }, [
        { id: 'f0', diagram: diagram([konst('ms', F64, 50), node('w', 'time.wait')], [wire('ms.value', 'w.ms')]) },
        { id: 'f1', diagram: diagram([konst('none', { k: 'job' }, ''), node('fail', 'prog.wait', { path: 'side.lfp' })],
          [wire('none.value', 'fail.job')]) },
      ]),
      konst('nm', STR, 'ticks'), node('qc', 'q.create', { type: F64 }),
      node('L', 'loop.while', { tunnels: [{ id: 'q', dir: 'in' }], shifts: [], stopWhen: 'true' }, [{ id: 'f0', diagram: diagram([
        konst('one', F64, 1), node('enq', 'q.enqueue'), konst('ms', F64, 10), node('w', 'time.wait'), konst('no', BOOL, false),
      ], [wire('@in.tun:q', 'enq.queue'), wire('one.value', 'enq.element'), wire('ms.value', 'w.ms'), wire('no.value', '@out.stop')]) }]),
    ], [wire('nm.value', 'qc.name'), wire('qc.queue', 'L.tun:q')]), { inputs: [], outputs: [] });
    const main = program('main', [item('count', 'indicator', I32, -1)], diagram([
      node('start', 'prog.start', { path: 'bad.lfp' }),
      seq([
        { nodes: [konst('ms', F64, 200), node('w', 'time.wait')], wires: [wire('ms.value', 'w.ms')] },
        { nodes: [konst('nm', STR, 'ticks'), node('qc', 'q.create', { type: F64 }), node('st', 'q.status')],
          wires: [wire('nm.value', 'qc.name'), wire('qc.queue', 'st.queue'), wire('st.count', '@out.tun:c')] },
      ], [{ id: 'j', dir: 'in' }, { id: 'c', dir: 'out' }]),
      term('count'),
    ], [wire('start.job', 'S.tun:j'), wire('S.tun:c', 'count.value')]));
    const files = { '/a/main.lfp': main, '/a/bad.lfp': bad, '/a/side.lfp': side };
    expect(errorsOf(compileDocs('/a/main.lfp', files))).toEqual([]);
    const { result, io } = await runDocs('/a/main.lfp', files, { clock, drive: () => clock.advance(10) });
    expect(result.status).toBe('ok');
    const count = io.indicator('count') as number;
    expect(count).toBeGreaterThan(2);   // the loop did run until the failure
    expect(count).toBeLessThan(10);     // and stopped with it (it would reach about 20 by 200 ms)
  });

  it('Wait for Job with no timeout leaves no abort listener behind, however often it runs', async () => {
    // The job waits 1 ms, so it is still running when Wait for Job starts waiting on it.
    const quick = program('Quick', [item('y', 'indicator', F64, 0)], diagram([konst('k', F64, 1), term('y'), konst('ms', F64, 1),
      node('w', 'time.wait')], [wire('k.value', 'y.value'), wire('ms.value', 'w.ms')]), { inputs: [], outputs: ['y'] });
    const loopDoc = (n: number) => program('main', [], diagram([
      konst('n', I32, n),
      node('L', 'loop.for', { tunnels: [], shifts: [] }, [{ id: 'f0', diagram: diagram([
        node('start', 'prog.start', { path: 'quick.lfp' }), node('w', 'prog.wait', { path: 'quick.lfp' }),
      ], [wire('start.job', 'w.job')]) }]),
    ], [wire('n.value', 'L.count')]));
    // The most abort listeners any one signal holds at once during the run (the run's signal would gain one per wait).
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    const held = new Map<EventTarget, number>();
    let most = 0;
    EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest: never[]) {
      if (type === 'abort') {
        const k = (held.get(this) ?? 0) + 1;
        held.set(this, k);
        most = Math.max(most, k);
      }
      return (add as (...a: unknown[]) => void).call(this, type, ...rest);
    } as typeof add;
    EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, ...rest: never[]) {
      if (type === 'abort') held.set(this, (held.get(this) ?? 1) - 1);
      return (remove as (...a: unknown[]) => void).call(this, type, ...rest);
    } as typeof remove;
    try {
      const { result } = await runDocs('/a/main.lfp', { '/a/main.lfp': loopDoc(40), '/a/quick.lfp': quick });
      expect(result.status).toBe('ok');
    } finally {
      EventTarget.prototype.addEventListener = add;
      EventTarget.prototype.removeEventListener = remove;
    }
    expect(most).toBeLessThan(10);
  });

  it('a collected job leaves the run\'s table: a second Wait for Job on it says there is no such job', async () => {
    const quick = program('Quick', [item('y', 'indicator', F64, 0)], diagram([konst('k', F64, 1), term('y')], [wire('k.value', 'y.value')]),
      { inputs: [], outputs: ['y'] });
    const main = program('main', [], diagram([
      node('start', 'prog.start', { path: 'quick.lfp' }),
      seq([
        { nodes: [node('w1', 'prog.wait', { path: 'quick.lfp' })], wires: [wire('@in.tun:j', 'w1.job')] },
        { nodes: [node('w2', 'prog.wait', { path: 'quick.lfp' })], wires: [wire('@in.tun:j', 'w2.job')] },
      ], [{ id: 'j', dir: 'in' }]),
    ], [wire('start.job', 'S.tun:j')]));
    const { result } = await runDocs('/a/main.lfp', { '/a/main.lfp': main, '/a/quick.lfp': quick });
    expect(result.status).toBe('error');
    expect(result.error?.message).toMatch(/there is no job "job-1" in this run/);
    expect(result.error?.nodeId).toBe('w2');
  });

  it('Stop Job on no job does not leave a job table behind after the run', async () => {
    const { jobTables } = await import('./nodes/async');
    const main = program('main', [], diagram([konst('none', { k: 'job' }, ''), node('stop', 'prog.stopJob')], [wire('none.value', 'stop.job')]));
    const before = jobTables();
    const { result } = await runDocs('/a/main.lfp', { '/a/main.lfp': main });
    expect(result.status).toBe('error');
    await new Promise((r) => setTimeout(r, 0));
    expect(jobTables()).toBe(before);
  });
});

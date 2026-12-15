// Integration checks of real nodes through the real compiler and scheduler.
import { describe, expect, it } from 'vitest';
import type { ProgramDoc } from '../shared/model/types';
import type { DataType } from '../shared/types/datatype';
import { compile, describePorts } from './compile';
import { NodeRegistry } from './registry';
import { run } from './scheduler';
import { F64, ProgramBuilder, memIO, type MemIO } from './test-fixtures';
import { registerAll } from './nodes/index';

const reg = new NodeRegistry();
registerAll(reg);
const ROOT = '/p/main.lfp';

async function runDoc(doc: ProgramDoc, io: MemIO = memIO(), seed?: number) {
  const c = compile(ROOT, (p) => (p === ROOT ? doc : undefined), reg);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const result = await run(c.graph, io, 'run-1', seed === undefined ? {} : { seed }).done;
  return { result, io };
}

const REC: DataType = { k: 'record', fields: [{ name: 'v', type: F64 }, { name: 'label', type: { k: 'string' } }] };

describe('F2: rec.unbundle takes its field types from the wired record', () => {
  const doc = () => new ProgramBuilder('U')
    .control('r', REC, { v: 3.5, label: 'x' })
    .node('u', 'rec.unbundle', { names: ['v', 'label'] })
    .indicator('v', F64).indicator('label', { k: 'string' })
    .wire('r.value', 'u.rec').wire('u.v', 'v.value').wire('u.label', 'label.value').doc;

  it('compiles and runs without fields in the saved config', async () => {
    const { result, io } = await runDoc(doc());
    expect(result.status).toBe('ok');
    expect(io.indicator('v')).toBe(3.5);
    expect(io.indicator('label')).toBe('x');
  });

  it('describePorts reports the typed outputs', () => {
    const d = doc();
    const typeOf = describePorts(ROOT, (p) => (p === ROOT ? d : undefined), reg);
    expect(typeOf('', { node: 'u', port: 'v' }, 'out')?.type).toEqual(F64);
    expect(typeOf('', { node: 'u', port: 'label' }, 'out')?.type).toEqual({ k: 'string' });
  });

  it('a name the record does not have is a compile error', () => {
    const d = new ProgramBuilder('U').control('r', REC, { v: 1, label: '' })
      .node('u', 'rec.unbundle', { names: ['nope'] }).wire('r.value', 'u.rec').doc;
    const c = compile(ROOT, (p) => (p === ROOT ? d : undefined), reg);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.errors[0]).toMatchObject({ code: 'type-mismatch', nodeId: 'u', message: 'Unbundle: the record has no field named "nope".' });
  });

  it('a wire that is not a record is a compile error on that wire', () => {
    const d = new ProgramBuilder('U').control('r', F64, 1).node('u', 'rec.unbundle', { names: ['v'] }).wire('r.value', 'u.rec', 'wr').doc;
    const c = compile(ROOT, (p) => (p === ROOT ? d : undefined), reg);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.errors[0]).toMatchObject({ wireId: 'wr', message: 'Unbundle: input record needs a record, but the wire brings a number.' });
  });
});

const I32T: DataType = { k: 'i32' };
const c = (b: ProgramBuilder | import('./test-fixtures').DiagramBuilder, id: string, v: number, t: DataType = F64) => b.const(id, t, v);

describe('stateful nodes keep one state per (callPath, node) for the whole run', () => {
  // Two independent PID loops on first-order plants inside one While loop: 200 steps of 50 ms = 10 s.
  function pidProgram(): ProgramDoc {
    const p = new ProgramBuilder('PID');
    p.indicator('y1', F64).indicator('y2', F64);
    p.struct('loop', 'loop.while', { shifts: [{ id: 'y1', type: F64 }, { id: 'y2', type: F64 }] }, [(f) => {
      c(f, 'sp1', 1); c(f, 'sp2', 3); c(f, 'kp', 1.2); c(f, 'ki', 2); c(f, 'dt', 0.05); c(f, 'K', 2); c(f, 'tau', 0.5);
      c(f, 'n', 199, I32T);
      for (const k of ['1', '2']) {
        f.node(`pid${k}`, 'ctl.pid').node(`plant${k}`, 'ctl.plant1')
          .wire(`sp${k}.value`, `pid${k}.setpoint`).wire(`@in.sr:y${k}`, `pid${k}.measured`)
          .wire('kp.value', `pid${k}.kp`).wire('ki.value', `pid${k}.ki`).wire('dt.value', `pid${k}.dt`)
          .wire(`pid${k}.output`, `plant${k}.u`).wire('K.value', `plant${k}.K`).wire('tau.value', `plant${k}.tau`)
          .wire('dt.value', `plant${k}.dt`).wire(`plant${k}.y`, `@out.sr:y${k}`);
      }
      f.node('ge', 'cmp.ge').wire('@in.i', 'ge.a').wire('n.value', 'ge.b').wire('ge.value', '@out.stop');
    }]);
    p.wire('loop.sr:y1', 'y1.value').wire('loop.sr:y2', 'y2.value');
    return p.doc;
  }

  it('a PID on plant1 inside a While loop reaches its setpoint, and two loops do not share memory', async () => {
    const { result, io } = await runDoc(pidProgram());
    expect(result.status).toBe('ok');
    expect(Math.abs((io.indicator('y1') as number) - 1)).toBeLessThan(0.02);
    expect(Math.abs((io.indicator('y2') as number) - 3)).toBeLessThan(0.06);
  });

  it('two call sites of one subprogram keep separate state, and each keeps it across loop iterations', async () => {
    const child = new ProgramBuilder('Ramp').indicator('out', F64);
    c(child, 'target', 10); c(child, 'rate', 1); c(child, 'dt', 1);
    child.node('ramp', 'ctl.ramp').wire('target.value', 'ramp.target').wire('rate.value', 'ramp.rate').wire('dt.value', 'ramp.dt')
      .wire('ramp.value', 'out.value').connector([], ['out']);
    const p = new ProgramBuilder('Main').indicator('a', F64).indicator('b', F64);
    c(p, 'n', 3, I32T);
    p.struct('loop', 'loop.for', { tunnels: [{ id: 'a', dir: 'out', mode: 'last' }, { id: 'b', dir: 'out', mode: 'last' }] }, [(f) => {
      f.node('A', 'sub', { path: 'ramp.lfp' }).node('B', 'sub', { path: 'ramp.lfp' })
        .wire('A.out:out', '@out.tun:a').wire('B.out:out', '@out.tun:b');
    }]);
    p.wire('n.value', 'loop.count').wire('loop.tun:a', 'a.value').wire('loop.tun:b', 'b.value');
    // One instance per call site (a reentrant program). A new program is non-reentrant: one shared instance.
    const docs: Record<string, ProgramDoc> = { [ROOT]: p.doc, '/p/ramp.lfp': { ...child.doc, reentrancy: 'preallocated' } };
    const cr = compile(ROOT, (x) => docs[x], reg);
    if (!cr.ok) throw new Error(cr.errors[0].message);
    const io = memIO();
    expect((await run(cr.graph, io, 'r').done).status).toBe('ok');
    expect([io.indicator('a'), io.indicator('b')]).toEqual([3, 3]);
  });

  it('state starts fresh on every run', async () => {
    const a = await runDoc(pidProgram());
    const b = await runDoc(pidProgram());
    expect(b.io.indicator('y1')).toBe(a.io.indicator('y1'));
  });
});

describe('seeded random source', () => {
  const doc = () => new ProgramBuilder('R')
    .node('r', 'num.random').indicator('v', F64).wire('r.value', 'v.value')
    .node('nz', 'sig.noise').const('n', F64, 8).const('fs', F64, 100).indicator('w', { k: 'waveform' })
    .wire('n.value', 'nz.n').wire('fs.value', 'nz.fs').wire('nz.wave', 'w.value').doc;
  const runWith = async (seed: number | undefined, runId: string) => {
    const c2 = compile(ROOT, (p) => (p === ROOT ? doc() : undefined), reg);
    if (!c2.ok) throw new Error(c2.errors[0].message);
    const io = memIO();
    await run(c2.graph, io, runId, seed === undefined ? {} : { seed }).done;
    return { v: io.indicator('v') as number, y: (io.indicator('w') as { y: number[] }).y };
  };

  it('the same RunOptions.seed repeats num.random and sig.noise across runs', async () => {
    const a = await runWith(7, 'run-a');
    const b = await runWith(7, 'run-b');
    expect(b.v).toBe(a.v);
    expect(b.y).toEqual(a.y);
    expect(a.v).toBeGreaterThanOrEqual(0);
    expect(a.v).toBeLessThan(1);
  });

  it('a different seed gives different numbers', async () => {
    const a = await runWith(7, 'run-a');
    const b = await runWith(8, 'run-a');
    expect(b.v).not.toBe(a.v);
    expect(b.y).not.toEqual(a.y);
  });

  it('without a seed each run id gives its own sequence', async () => {
    const a = await runWith(undefined, 'run-x');
    const b = await runWith(undefined, 'run-y');
    expect(b.v).not.toBe(a.v);
  });
});

describe('error-port convention: errIn skips, other error inputs still run', () => {
  function recordingPool() {
    const calls: string[] = [];
    let seq = 0;
    const pool = {
      calls,
      open: async (r: string) => {
        calls.push(`open ${r}`);
        return `s${++seq}`;
      },
      query: async (_id: string, cmd: string) => {
        calls.push(`query ${cmd}`);
        return '3.3';
      },
      write: async (_id: string, cmd: string) => {
        calls.push(`write ${cmd}`);
      },
      read: async () => '',
      close: async (id: string) => {
        calls.push(`close ${id}`);
      },
      closeAll: async () => {},
      clear: async () => {},
      discover: async () => [],
      info: () => ({ resource: 'SIM::DMM', simulated: true, idn: 'x' }),
    };
    return pool;
  }

  it('a skipped node passes its session through, and Close Instrument still closes it', async () => {
    const pool = recordingPool();
    const io = memIO();
    io.sessions = pool;
    const doc = new ProgramBuilder('E')
      .const('res', { k: 'string' }, 'SIM::DMM').node('open', 'instr.open').wire('res.value', 'open.resource')
      .const('code', I32T, 7).node('mk', 'err.make').wire('code.value', 'mk.code')
      .const('cmd', { k: 'string' }, 'VOLT 1').node('wr', 'instr.write')
      .wire('open.session', 'wr.session').wire('cmd.value', 'wr.command').wire('mk.value', 'wr.errIn')
      .node('cl', 'instr.close').wire('wr.session', 'cl.session').wire('wr.errOut', 'cl.errorIn')
      .indicator('sess', { k: 'session' }).wire('wr.session', 'sess.value')
      .node('txt', 'err.text').wire('cl.errOut', 'txt.in').indicator('msg', { k: 'string' }).wire('txt.value', 'msg.value')
      .node('clr', 'err.clear').wire('cl.errOut', 'clr.in').indicator('cleared', { k: 'error' }).wire('clr.value', 'cleared.value')
      .doc;
    const { result } = await runDoc(doc, io);
    expect(result.status).toBe('ok');
    expect(pool.calls).toEqual(['open SIM::DMM', 'close s1']);   // the write was skipped
    expect(io.indicator('sess')).toBe('s1');
    expect(io.indicator('msg')).toBe('Error 7 at ');
    expect(io.indicator('cleared')).toEqual({ status: false, code: 0, source: '' });
  });

  it('Merge Errors runs with errors on its inputs', async () => {
    const doc = new ProgramBuilder('M')
      .const('c1', I32T, 5).node('e1', 'err.make').wire('c1.value', 'e1.code')
      .node('m', 'err.merge').wire('e1.value', 'm.in1')
      .indicator('out', { k: 'error' }).wire('m.value', 'out.value').doc;
    const { result, io } = await runDoc(doc);
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toMatchObject({ status: true, code: 5 });
  });

  it('no registered node names an error input errIn unless it may be skipped', () => {
    // Nodes whose job is to act on an incoming error must not use the id errIn (the scheduler skips those).
    const mustRun = ['err.clear', 'err.text', 'err.merge', 'instr.close'];
    for (const kind of mustRun) {
      const def = reg.get(kind)!;
      const ins = typeof def.inputs === 'function' ? def.inputs({ count: 2 }) : def.inputs;
      expect(ins.map((p) => p.id), kind).not.toContain('errIn');
    }
  });
});

describe('small node fixes', () => {
  it('arr.index on an empty list gives the element type default through the scheduler', async () => {
    const doc = new ProgramBuilder('I')
      .const('l', { k: 'array', of: { k: 'string' } }, []).node('ix', 'arr.index').wire('l.value', 'ix.arr')
      .indicator('s', { k: 'string' }).wire('ix.value', 's.value')
      .const('b', { k: 'array', of: { k: 'bool' } }, []).node('ib', 'arr.index').wire('b.value', 'ib.arr')
      .indicator('flag', { k: 'bool' }).wire('ib.value', 'flag.value').doc;
    const { result, io } = await runDoc(doc);
    expect(result.status).toBe('ok');
    expect(io.indicator('s')).toBe('');
    expect(io.indicator('flag')).toBe(false);
  });

  it('time.wait is not pure', () => {
    expect(reg.get('time.wait')!.effects).toBe('io');
  });
});

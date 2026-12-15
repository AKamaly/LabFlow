import { afterEach, describe, expect, it } from 'vitest';
import { SessionPool } from '../../io/session-pool';
import { addDrivers, resetDriverLibrary } from '../../io/drivers/runtime';
import type { Driver } from '../../io/drivers/schema';
import type { SessionPoolLike } from '../registry';
import { sessionsOf } from './session-log';
import { runAsync } from './test-helpers';

afterEach(() => resetDriverLibrary());

async function openSim(sessions: SessionPoolLike, resource: string, runId = 'cls-run') {
  const o = await runAsync('instr.open', { resource }, {}, { sessions, runId });
  expect(o.errOut.status).toBe(false);
  return o.session as string;
}

/** A pool for one fake instrument: `answer` gives each query's reply; writes are logged. */
function fakeInstrument(idn: string | undefined, answer: (cmd: string) => string): SessionPoolLike & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    open: async () => 's1',
    query: async (_id, cmd) => { log.push(`? ${cmd}`); return cmd === '*IDN?' && idn ? idn : answer(cmd); },
    write: async (_id, cmd) => { log.push(cmd); },
    read: async () => '',
    close: async () => {},
    closeAll: async () => {},
    clear: async () => {},
    discover: async () => [],
    info: () => ({ resource: 'TCPIP0::10.0.0.9::INSTR', simulated: false }),
  };
}

const drv = (cls: Driver['class'], idn: string, ops: Driver['ops']): Driver => ({ format: 'labflow.driver', version: 1, class: cls, name: `ACME ${cls}`, match: { idn }, ops });

describe('class nodes on the simulators', () => {
  it('dmm.read on SIM::DMM returns volts', async () => {
    const sessions = new SessionPool({ seed: 3 });
    const session = await openSim(sessions, 'SIM::DMM');
    const c = await runAsync('dmm.configure', { session }, { function: 'vdc' }, { sessions });
    expect(c.errOut.status).toBe(false);
    const r = await runAsync('dmm.read', { session }, {}, { sessions });
    expect(r.errOut.status).toBe(false);
    expect(r.unit).toBe('V');
    expect(Math.abs(r.value - 3.3)).toBeLessThan(0.02);
    expect(r.session).toBe(session);
    await sessions.closeAll();
  });

  it('psu.set, psu.output and psu.measure drive SIM::PSU', async () => {
    const sessions = new SessionPool();
    const session = await openSim(sessions, 'SIM::PSU');
    expect((await runAsync('psu.set', { session, channel: 1, volts: 5, amps: 0.5 }, {}, { sessions })).errOut.status).toBe(false);
    expect((await runAsync('psu.output', { session, on: true }, {}, { sessions })).errOut.status).toBe(false);
    const m = await runAsync('psu.measure', { session }, {}, { sessions });
    expect(m).toMatchObject({ volts: 5, amps: 0, errOut: { status: false } });
    await runAsync('psu.output', { session, on: false }, {}, { sessions });
    expect((await runAsync('psu.measure', { session }, {}, { sessions })).volts).toBe(0);
    await sessions.closeAll();
  });

  it('scope.configure and scope.acquire on SIM::SCOPE give a 100 kS/s waveform', async () => {
    const sessions = new SessionPool();
    const session = await openSim(sessions, 'SIM::SCOPE');
    const c = await runAsync('scope.configure', { session, channel: 1, vdiv: 0.5, timebase: 0.001, trigger: 0 }, { coupling: 'dc' }, { sessions });
    expect(c.errOut.status).toBe(false);
    const a = await runAsync('scope.acquire', { session, channel: 1 }, {}, { sessions });
    expect(a.errOut.status).toBe(false);
    expect(a.waveform.y).toHaveLength(1000);
    expect(a.waveform.dt).toBeCloseTo(1e-5, 12);
    expect(a.waveform.y[25]).toBeCloseTo(1, 5);
    expect(await sessions.query(session, 'SYST:ERR?', new AbortController().signal)).toBe('+0,"No error"');
    await sessions.closeAll();
  });

  it('5601 when no driver matches', async () => {
    const sessions = new SessionPool();
    const session = await openSim(sessions, 'SIM::DMM');
    const r = await runAsync('psu.set', { session, volts: 1, amps: 0.1 }, {}, { sessions });
    expect(r.errOut).toEqual({ status: true, code: 5601, source: "No psu driver matches 'LabFlow,SIM-DMM,0,1.0'" });
    expect(r.session).toBe(session);
    await sessions.closeAll();
  });

  it('5602 when the driver lacks the operation', async () => {
    const sessions = new SessionPool();
    const session = await openSim(sessions, 'SIM::DMM');
    const r = await runAsync('dmm.configure', { session }, { function: 'iac' }, { sessions });
    expect(r.errOut).toMatchObject({ status: true, code: 5602 });
    expect(r.errOut.source).toContain("no 'configure.iac' operation");
    await sessions.closeAll();
  });
});

describe('class nodes with driver files', () => {
  it('scope.acquire parses an IEEE 488.2 definite-length block #3100...', async () => {
    addDrivers([drv('scope', '^ACME,SCOPE-X1,', {
      acquire: { write: [':WAV:SOUR CHAN{{channel}}', ':WAV:FORM BYTE'], query: ':WAV:DATA?', parse: 'ieee488Block', scale: 0.01 },
    })]);
    const bytes = Array.from({ length: 100 }, (_, i) => String.fromCharCode(i)).join('');
    const sessions = fakeInstrument('ACME,SCOPE-X1,SN1,1.0', (c) => (c === ':WAV:DATA?' ? `#3100${bytes}` : ''));
    const a = await runAsync('scope.acquire', { session: 's1', channel: 2 }, {}, { sessions });
    expect(a.errOut.status).toBe(false);
    expect(a.waveform.y).toHaveLength(100);
    expect(a.waveform.y[0]).toBe(0);
    expect(a.waveform.y[99]).toBeCloseTo(0.99, 12);
    expect(a.waveform.dt).toBe(1);
    expect(sessions.log).toEqual(['? *IDN?', ':WAV:SOUR CHAN2', ':WAV:FORM BYTE', '? :WAV:DATA?']);
  });

  it('the IDN asked by a class node reaches the report footer', async () => {
    addDrivers([drv('dmm', '^ACME,DMM', { 'configure.vdc': { write: ['CONF:VOLT:DC {{range}}'] }, read: { query: 'READ?', parse: 'number' } })]);
    const sessions = fakeInstrument('ACME,DMM-9,SN2,2.0', () => '1.25');
    await runAsync('instr.open', { resource: 'TCPIP0::10.0.0.9::INSTR' }, {}, { sessions, runId: 'cls-idn' });
    const r = await runAsync('dmm.read', { session: 's1' }, {}, { sessions, runId: 'cls-idn' });
    expect(r).toMatchObject({ value: 1.25, unit: '' });
    expect(sessionsOf('cls-idn')).toEqual([{ resource: 'TCPIP0::10.0.0.9::INSTR', idn: 'ACME,DMM-9,SN2,2.0', simulated: false }]);
  });

  it('dmm.configure with a fixed range and NPLC fills both lines; auto range uses the .auto operation', async () => {
    addDrivers([drv('dmm', '^ACME,DMM', {
      'configure.res4w': { write: ['CONF:FRES {{range}}', 'FRES:NPLC {{nplc}}'] },
      'configure.res4w.auto': { write: ['CONF:FRES', 'FRES:RANG:AUTO ON', 'FRES:NPLC {{nplc}}'] },
      read: { query: 'READ?', parse: 'number' },
    })]);
    const sessions = fakeInstrument('ACME,DMM-9,SN2,2.0', () => '+1.000000E+03');
    await runAsync('dmm.configure', { session: 's1', range: 1000, nplc: 10 }, { function: 'res4w' }, { sessions });
    await runAsync('dmm.configure', { session: 's1' }, { function: 'res4w' }, { sessions });
    const r = await runAsync('dmm.read', { session: 's1' }, {}, { sessions });
    expect(r).toMatchObject({ value: 1000, unit: 'Ω' });
    expect(sessions.log.filter((l) => !l.startsWith('?'))).toEqual(['CONF:FRES 1000', 'FRES:NPLC 10', 'CONF:FRES', 'FRES:RANG:AUTO ON']);
  });

  it('fgen.set maps the shape, fgen.output switches the channel', async () => {
    addDrivers([drv('fgen', '^ACME,FG', {
      set: { write: [':CHAN{{channel}}:BASE:WAV {{shape}}', ':CHAN{{channel}}:BASE:FREQ {{frequency}}', ':CHAN{{channel}}:BASE:AMPL {{amplitude}}', ':CHAN{{channel}}:BASE:OFFS {{offset}}'],
        map: { shape: { sine: 'SINe', square: 'SQUare' } } },
      'output.on': { write: [':CHAN{{channel}}:OUTP ON'] },
      'output.off': { write: [':CHAN{{channel}}:OUTP OFF'] },
    })]);
    const sessions = fakeInstrument('ACME,FG-2,SN3,1.0', () => '');
    const s = await runAsync('fgen.set', { session: 's1', channel: 2, frequency: 1000, amplitude: 2 }, { shape: 'square' }, { sessions });
    expect(s.errOut.status).toBe(false);
    await runAsync('fgen.output', { session: 's1', channel: 2, on: true }, {}, { sessions });
    expect(sessions.log.slice(1)).toEqual([':CHAN2:BASE:WAV SQUare', ':CHAN2:BASE:FREQ 1000', ':CHAN2:BASE:AMPL 2', ':CHAN2:BASE:OFFS 0', ':CHAN2:OUTP ON']);
    const bad = await runAsync('fgen.set', { session: 's1', frequency: 1, amplitude: 1 }, { shape: 'noise' }, { sessions });
    expect(bad.errOut).toMatchObject({ status: true, code: 5604 });
  });

  it('eload.set picks the mode operation; eload.input and eload.measure', async () => {
    addDrivers([drv('eload', '^ACME,LOAD', {
      'set.cc': { write: ['SOUR:FUNC CURR', 'SOUR:CURR:LEV:IMM {{value}}'] },
      'set.cv': { write: ['SOUR:FUNC VOLT', 'SOUR:VOLT:LEV:IMM {{value}}'] },
      'input.on': { write: ['SOUR:INP:STAT ON'] },
      'input.off': { write: ['SOUR:INP:STAT OFF'] },
      'measure.volts': { query: 'MEAS:VOLT:DC?', parse: 'number' },
      'measure.amps': { query: 'MEAS:CURR:DC?', parse: 'number' },
    })]);
    const sessions = fakeInstrument('ACME,LOAD-1,SN4,1.0', (c) => (c === 'MEAS:VOLT:DC?' ? '4.98' : '0.75'));
    await runAsync('eload.set', { session: 's1', setpoint: 12 }, { mode: 'cv' }, { sessions });
    await runAsync('eload.input', { session: 's1', on: true }, {}, { sessions });
    const m = await runAsync('eload.measure', { session: 's1' }, {}, { sessions });
    expect(m).toMatchObject({ volts: 4.98, amps: 0.75 });
    expect(sessions.log.filter((l) => !l.startsWith('?'))).toEqual(['SOUR:FUNC VOLT', 'SOUR:VOLT:LEV:IMM 12', 'SOUR:INP:STAT ON']);
    const cp = await runAsync('eload.set', { session: 's1', setpoint: 10 }, { mode: 'cp' }, { sessions });
    expect(cp.errOut).toMatchObject({ status: true, code: 5602 });
  });

  it('an incoming error skips the call; abort is rethrown; a bad channel is refused', async () => {
    const sessions = fakeInstrument('LabFlow,SIM-PSU,0,1.0', () => '');
    const errIn = { status: true, code: 9, source: 'before' };
    const p = await runAsync('psu.set', { session: 's1', volts: 1, amps: 1, errIn }, {}, { sessions });
    expect(p.errOut).toEqual(errIn);
    expect(sessions.log).toEqual([]);
    const ch = await runAsync('psu.set', { session: 's1', channel: 1.5, volts: 1, amps: 1 }, {}, { sessions });
    expect(ch.errOut).toMatchObject({ status: true, code: 5604 });
    const ac = new AbortController();
    const aborting = { ...sessions, write: async () => { ac.abort(); throw Object.assign(new Error('Aborted'), { name: 'AbortError' }); } };
    await expect(runAsync('psu.set', { session: 's1', volts: 1, amps: 1 }, {}, { sessions: aborting, signal: ac.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });
});

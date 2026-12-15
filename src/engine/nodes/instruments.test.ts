import { describe, expect, it } from 'vitest';
import type { SessionPoolLike } from '../registry';
import { runAsync } from './test-helpers';
import { sessionsOf } from './session-log';

/** A fake pool that mimics SIM::DMM. */
function fakePool(opts: { reply?: string } = {}): SessionPoolLike & { calls: string[] } {
  const open = new Map<string, string>();
  const calls: string[] = [];
  let seq = 0;
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  const need = (id: string) => {
    if (!open.has(id)) throw new Error(`Session ${id} is not open.`);
  };
  return {
    calls,
    async open(r) {
      const id = `s${++seq}`;
      open.set(id, r);
      return id;
    },
    async query(id, cmd) {
      need(id);
      calls.push(`query ${cmd}`);
      if (opts.reply !== undefined) return opts.reply;
      if (cmd === '*IDN?') return 'LabFlow,SIM-DMM,0,1.0';
      if (cmd === 'MEAS:VOLT:DC?') return `${(3.3 + noise() * 0.9).toExponential(6).replace('e+0', 'E+0').replace('e', 'E')}`;
      return '';
    },
    async write(id, cmd) {
      need(id);
      calls.push(`write ${cmd}`);
    },
    async read(id) {
      need(id);
      return 'pending';
    },
    async close(id) {
      open.delete(id);
    },
    async closeAll() {
      open.clear();
    },
    async clear(id) {
      need(id);
      calls.push('clear');
    },
    async discover() {
      return [
        { resource: 'SIM::DMM', via: 'sim', description: 'Simulated digital multimeter' },
        { resource: 'SIM::PSU', via: 'sim', description: 'Simulated power supply' },
        { resource: 'TCPIP0::1.2.3.4::INSTR', via: 'mdns', description: 'LXI' },
      ];
    },
    info(id) {
      need(id);
      return { resource: open.get(id)!, simulated: open.get(id)!.startsWith('SIM::'), idn: 'LabFlow,SIM-DMM,0,1.0' };
    },
  };
}

describe('instrument nodes', () => {
  it('open SIM::DMM -> queryNumber -> close reads 3.3 within 0.01', async () => {
    const sessions = fakePool();
    const o = await runAsync('instr.open', { resource: 'SIM::DMM' }, {}, { sessions });
    expect(o.errOut.status).toBe(false);
    const q = await runAsync('instr.queryNumber', { session: o.session, command: 'MEAS:VOLT:DC?' }, {}, { sessions });
    expect(q.errOut.status).toBe(false);
    expect(Math.abs(q.value - 3.3)).toBeLessThanOrEqual(0.01);
    expect(q.session).toBe(o.session);
    const c = await runAsync('instr.close', { session: o.session }, {}, { sessions });
    expect(c.errOut.status).toBe(false);
  });

  it('queryNumber on ERR sets errOut 5101', async () => {
    const sessions = fakePool({ reply: 'ERR' });
    const o = await runAsync('instr.open', { resource: 'SIM::DMM' }, {}, { sessions });
    const q = await runAsync('instr.queryNumber', { session: o.session, command: 'MEAS:VOLT:DC?' }, {}, { sessions });
    expect(q.errOut).toEqual({ status: true, code: 5101, source: "MEAS:VOLT:DC? replied 'ERR', no number" });
  });

  it('a closed session gives an error, not a crash', async () => {
    const sessions = fakePool();
    const o = await runAsync('instr.open', { resource: 'SIM::DMM' }, {}, { sessions });
    await runAsync('instr.close', { session: o.session }, {}, { sessions });
    const q = await runAsync('instr.query', { session: o.session, command: '*IDN?' }, {}, { sessions });
    expect(q.errOut.status).toBe(true);
    expect(q.errOut.code).toBe(5102);
    expect(q.text).toBe('');
  });

  it('an incoming error skips the instrument call and passes through', async () => {
    const sessions = fakePool();
    const errIn = { status: true, code: 7, source: 'earlier' };
    const q = await runAsync('instr.query', { session: 's1', command: '*IDN?', errIn }, {}, { sessions });
    expect(q.errOut).toEqual(errIn);
    expect(sessions.calls).toEqual([]);
  });

  it('close still closes the session when an error comes in on errorIn', async () => {
    const sessions = fakePool();
    const o = await runAsync('instr.open', { resource: 'SIM::DMM' }, {}, { sessions });
    const errorIn = { status: true, code: 7, source: 'earlier' };
    const c = await runAsync('instr.close', { session: o.session, errorIn }, {}, { sessions });
    expect(c.errOut).toEqual(errorIn);
    const q = await runAsync('instr.query', { session: o.session, command: '*IDN?' }, {}, { sessions });
    expect(q.errOut.code).toBe(5102);
  });

  it('open records the session for the report footer; open failure gives an error', async () => {
    const sessions = fakePool();
    const o = await runAsync('instr.open', { resource: 'SIM::DMM' }, {}, { sessions, runId: 'r-open' });
    expect(sessionsOf('r-open')).toEqual([{ resource: 'SIM::DMM', idn: 'LabFlow,SIM-DMM,0,1.0', simulated: true }]);
    expect(o.session).toBeTruthy();
    const bad = { ...sessions, open: async () => { throw new Error('no such instrument'); } } as SessionPoolLike;
    const b = await runAsync('instr.open', { resource: 'TCPIP::x::5025::SOCKET' }, {}, { sessions: bad });
    expect(b.errOut.status).toBe(true);
    expect(b.session).toBe('');
  });

  it('write, read, clear and find', async () => {
    const sessions = fakePool();
    const o = await runAsync('instr.open', { resource: 'SIM::DMM' }, {}, { sessions });
    expect((await runAsync('instr.write', { session: o.session, command: 'CONF:VOLT:DC' }, {}, { sessions })).errOut.status).toBe(false);
    expect((await runAsync('instr.read', { session: o.session }, {}, { sessions })).text).toBe('pending');
    const c = await runAsync('instr.clear', { session: o.session }, {}, { sessions });
    expect(c.errOut.status).toBe(false);
    expect(sessions.calls).toContain('clear');
    expect(sessions.calls).not.toContain('write *CLS');
    const f = await runAsync('instr.find', { filter: 'dmm' }, {}, { sessions });
    expect(f.resources).toEqual(['SIM::DMM']);
    const g = await runAsync('instr.find', { filter: '' }, {}, { sessions });
    expect(g.resources).toEqual(['SIM::DMM', 'SIM::PSU', 'TCPIP0::1.2.3.4::INSTR']);
  });

  it('find failure becomes an error value', async () => {
    const sessions = { ...fakePool(), discover: async () => { throw new Error('libusb missing'); } } as SessionPoolLike;
    const f = await runAsync('instr.find', {}, {}, { sessions });
    expect(f.errOut).toMatchObject({ status: true, code: 5104 });
    expect(f.resources).toEqual([]);
  });

  it('abort is rethrown, not turned into an error value', async () => {
    const ac = new AbortController();
    const sessions = { ...fakePool(), query: async () => { ac.abort(); throw Object.assign(new Error('Aborted'), { name: 'AbortError' }); } } as SessionPoolLike;
    await expect(runAsync('instr.query', { session: 's1', command: 'X?' }, {}, { sessions, signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

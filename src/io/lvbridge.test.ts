import { afterEach, describe, expect, it } from 'vitest';
import { startFakeBridge, type FakeBridge, type FakeBridgeOpts } from '../../test/fixtures/interop/fake-bridge';
import { BridgeError, LvBridgeClient, fromWire, parseBridgeResource, parseWireType, toWire } from './lvbridge';

const TOKEN = 'test-token-123';
const REC = { k: 'record', fields: [{ name: 'gain', type: { k: 'f64' } }, { name: 'label', type: { k: 'string' } }] };
const ARR = { k: 'array', of: { k: 'i32' } };

const VIS: FakeBridgeOpts['vis'] = {
  'C:\\tests\\scale.vi': {
    inputs: [{ name: 'settings', type: REC, required: true }, { name: 'counts', type: ARR }],
    outputs: [{ name: 'settings out', type: REC }, { name: 'doubled', type: ARR }],
    run: (i) => {
      const s = i.settings as { gain: number; label: string };
      return { outputs: { 'settings out': { gain: s.gain * 10, label: `${s.label}!` }, doubled: (i.counts as number[]).map((x) => x * 2) } };
    },
  },
  'C:\\tests\\fails.vi': {
    inputs: [], outputs: [{ name: 'value', type: { k: 'f64' } }],
    run: () => ({ outputs: { value: 0 }, error: { status: true, code: -200279, source: 'DAQ read in fails.vi' } }),
  },
  'C:\\tests\\slow.vi': { inputs: [], outputs: [], run: () => 'hang' },
};
const FOLDERS = { 'C:\\tests': [{ name: 'scale.vi', kind: 'vi' as const }, { name: 'sub', kind: 'folder' as const }] };

let bridge: FakeBridge | undefined;
let client: LvBridgeClient | undefined;
afterEach(async () => {
  client?.close();
  client = undefined;
  await bridge?.close();
  bridge = undefined;
});

async function connect(token = TOKEN) {
  bridge = await startFakeBridge({ token: TOKEN, vis: VIS, folders: FOLDERS });
  client = await LvBridgeClient.connect(bridge.resource, token);
  return client;
}

describe('parseBridgeResource', () => {
  it('reads LVBRIDGE::host::port', () => {
    expect(parseBridgeResource('LVBRIDGE::lab-pc.local::6342')).toEqual({ host: 'lab-pc.local', port: 6342 });
    expect(parseBridgeResource('lvbridge::10.0.0.5::80')).toEqual({ host: '10.0.0.5', port: 80 });
    expect(parseBridgeResource('LVBRIDGE::host')).toBeNull();
    expect(parseBridgeResource('LVBRIDGE::host::0')).toBeNull();
    expect(parseBridgeResource('LVBRIDGE::host::70000')).toBeNull();
    expect(parseBridgeResource('TCPIP::host::5025::SOCKET')).toBeNull();
  });
});

describe('LvBridgeClient', () => {
  it('says hello with the token and the protocol version first', async () => {
    await connect();
    expect(bridge!.received[0]).toMatchObject({ op: 'hello', token: TOKEN, protocol: 1, client: 'LabFlow' });
  });

  it('call round-trips a record and an array', async () => {
    const c = await connect();
    const r = await c.call('C:\\tests\\scale.vi', { settings: { gain: 1.5, label: 'ch0' }, counts: [1, 2, 3] });
    expect(r.outputs).toEqual({ 'settings out': { gain: 15, label: 'ch0!' }, doubled: [2, 4, 6] });
    expect(r.error).toEqual({ status: false, code: 0, source: '' });
    expect(bridge!.received[1]).toMatchObject({ op: 'call', vi: 'C:\\tests\\scale.vi', inputs: { counts: [1, 2, 3] } });
  });

  it('list and info', async () => {
    const c = await connect();
    expect(await c.list('C:\\tests')).toEqual(FOLDERS['C:\\tests']);
    const info = await c.info('C:\\tests\\scale.vi');
    expect(info.inputs).toEqual([{ name: 'settings', type: REC, required: true }, { name: 'counts', type: ARR, required: false }]);
    expect(info.outputs.map((p) => p.name)).toEqual(['settings out', 'doubled']);
  });

  it('gives the VI error out as the call error, and a gateway failure as a BridgeError with its code', async () => {
    const c = await connect();
    expect((await c.call('C:\\tests\\fails.vi', {})).error).toEqual({ status: true, code: -200279, source: 'DAQ read in fails.vi' });
    const err = await c.call('C:\\tests\\missing.vi', {}).catch((e) => e);
    expect(err).toBeInstanceOf(BridgeError);
    expect(err).toMatchObject({ code: 'not-found', lvCode: 7 });
    expect(err.message).toContain('No VI at C:\\tests\\missing.vi');
  });

  it('abort cancels a running call within 1 s and tells the gateway', async () => {
    const c = await connect();
    const ac = new AbortController();
    const t0 = Date.now();
    const p = c.call('C:\\tests\\slow.vi', {}, { signal: ac.signal });
    setTimeout(() => ac.abort(), 50);
    const err = await p.catch((e) => e);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(err.name).toBe('AbortError');
    const callId = bridge!.received.find((m) => m.op === 'call')!.id;
    await new Promise((r) => setTimeout(r, 50));
    expect(bridge!.aborted).toEqual([callId]);
    // The connection is still usable afterwards.
    expect((await c.call('C:\\tests\\scale.vi', { settings: { gain: 1, label: '' }, counts: [] })).outputs.doubled).toEqual([]);
  });

  it('abort by call id', async () => {
    const c = await connect();
    const p = c.call('C:\\tests\\slow.vi', {}).catch((e) => e);
    await new Promise((r) => setTimeout(r, 30));
    const callId = String(bridge!.received.find((m) => m.op === 'call')!.id);
    await c.abort(callId);
    expect(await p).toMatchObject({ code: 'aborted' });
  });

  it('a call timeout rejects and asks the gateway to abort', async () => {
    const c = await connect();
    const err = await c.call('C:\\tests\\slow.vi', {}, { timeoutMs: 80 }).catch((e) => e);
    expect(err).toMatchObject({ code: 'timeout' });
    expect(err.message).toBe('The bridge call to C:\\tests\\slow.vi did not finish within 80 ms. LabFlow asked the bridge to abort it.');
    await new Promise((r) => setTimeout(r, 50));
    expect(bridge!.aborted).toHaveLength(1);
  });

  it('a wrong token is refused with a plain message', async () => {
    const err = await connect('wrong').catch((e) => e);
    expect(err).toBeInstanceOf(BridgeError);
    expect(err.code).toBe('unauthorized');
    expect(err.message).toBe(`The LabVIEW bridge at 127.0.0.1:${bridge!.port} refused the token. Copy the token shown by the bridge on that PC and paste it into LabFlow again.`);
  });

  it('a refused connection gives a plain message', async () => {
    bridge = await startFakeBridge({ token: TOKEN });
    const port = bridge.port;
    await bridge.close();
    bridge = undefined;
    const err = await LvBridgeClient.connect(`LVBRIDGE::127.0.0.1::${port}`, TOKEN).catch((e) => e);
    expect(err.message).toMatch(new RegExp(`^Could not reach the LabVIEW bridge at 127.0.0.1:${port}`));
  });

  it('a protocol version mismatch is refused', async () => {
    bridge = await startFakeBridge({ token: TOKEN, protocol: 9 });
    const err = await LvBridgeClient.connect(bridge.resource, TOKEN).catch((e) => e);
    expect(err).toMatchObject({ code: 'protocol' });
  });

  it('a dropped connection fails the pending call with a plain message', async () => {
    const c = await connect();
    const p = c.call('C:\\tests\\slow.vi', {});
    await new Promise((r) => setTimeout(r, 30));
    bridge!.dropAll();
    expect((await p.catch((e) => e)).message).toBe('The connection to the LabVIEW bridge closed.');
    expect(c.closed).toBe(true);
  });

  it('refuses a resource that is not a bridge address', async () => {
    await expect(LvBridgeClient.connect('SIM::DMM', TOKEN)).rejects.toThrow('"SIM::DMM" is not a bridge address. Use LVBRIDGE::host::port.');
  });
});

describe('wire values', () => {
  it('parses wire types, unknown ones become void', () => {
    expect(parseWireType({ k: 'array', of: { k: 'f64' } })).toEqual({ k: 'array', of: { k: 'f64' } });
    expect(parseWireType({ k: 'void', lv: 'refnum' })).toEqual({ k: 'void' });
    expect(parseWireType({ k: 'tensor' })).toEqual({ k: 'void' });
    expect(parseWireType(null)).toEqual({ k: 'void' });
  });

  it('fromWire checks and converts every LabFlow type', () => {
    expect(fromWire('NaN', { k: 'f64' }, 'x')).toBeNaN();
    expect(fromWire('-Infinity', { k: 'f64' }, 'x')).toBe(-Infinity);
    expect(fromWire(-5, { k: 'i32' }, 'x')).toBe(-5);
    expect(fromWire('On', { k: 'enum', items: ['Off', 'On'] }, 'x')).toBe(1);
    expect(fromWire({ t0: 1000, dt: 0.5, y: [1, 'NaN'] }, { k: 'waveform' }, 'x')).toEqual({ t0: 1000, dt: 0.5, y: [1, NaN] });
    expect(fromWire({ status: true, code: 5, source: 's' }, { k: 'error' }, 'x')).toEqual({ status: true, code: 5, source: 's' });
    expect(fromWire([[1, 2], [3]], { k: 'array', of: { k: 'array', of: { k: 'u32' } } }, 'x')).toEqual([[1, 2], [3]]);
    expect(fromWire(1_700_000_000_000, { k: 'time' }, 'x')).toBe(1_700_000_000_000);
    expect(fromWire(null, { k: 'void' }, 'x')).toBeUndefined();
  });

  it('fromWire refuses wrong shapes with a message that names the terminal', () => {
    expect(() => fromWire('abc', { k: 'f64' }, 'voltage')).toThrow('Bridge value "voltage" should be a number, got text.');
    expect(() => fromWire(1.5, { k: 'i32' }, 'n')).toThrow('Bridge value "n" should be an integer, got 1.5.');
    expect(() => fromWire(-1, { k: 'u32' }, 'n')).toThrow('Bridge value "n" should be an unsigned integer, got -1.');
    expect(() => fromWire({ gain: 1 }, REC as never, 'cfg')).toThrow('Bridge value "cfg.label" should be text, got nothing.');
    expect(() => fromWire([1, 'x'], ARR as never, 'counts')).toThrow('Bridge value "counts[1]" should be an integer, got text.');
    expect(() => fromWire(3, { k: 'enum', items: ['a'] }, 'mode')).toThrow('Bridge value "mode" should be a choice from 0 to 0, got 3.');
  });

  it('toWire sends non-finite numbers as text and records by field name', () => {
    expect(toWire(NaN, { k: 'f64' }, 'x')).toBe('NaN');
    expect(toWire(Infinity, { k: 'f64' }, 'x')).toBe('Infinity');
    expect(toWire({ gain: 2, label: 'a', extra: 1 }, REC as never, 'x')).toEqual({ gain: 2, label: 'a' });
    expect(toWire({ t0: 0, dt: 1, y: [NaN] }, { k: 'waveform' }, 'x')).toEqual({ t0: 0, dt: 1, y: ['NaN'] });
    expect(() => toWire('nope', { k: 'bool' }, 'flag')).toThrow('Bridge value "flag" should be true/false, got text.');
  });
});

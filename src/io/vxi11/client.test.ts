import { afterEach, describe, expect, it } from 'vitest';
import {
  DEVICE_CORE, Flags, Proc, Vxi11Error, encodeCreateLinkParms, encodeDeviceGenericParms, encodeDeviceReadParms,
  encodeDeviceWriteParms, openVxi11, vxi11ErrorMessage, type Vxi11Transport,
} from './client';
import { encodeCallMessage, frameRecord } from './rpc';
import { startFakeVxi11, type FakeVxi11, type FakeVxi11Options } from './fake-server';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

let fake: FakeVxi11 | undefined;
let t: Vxi11Transport | undefined;
afterEach(async () => {
  t?.abort();
  t = undefined;
  await fake?.close();
  fake = undefined;
});

async function open(opts: FakeVxi11Options = {}, extra: Partial<Parameters<typeof openVxi11>[0]> = {}) {
  fake = await startFakeVxi11(opts);
  t = await openVxi11({ host: '127.0.0.1', timeoutMs: 500, portmapperPort: fake.portmapper.port, ...extra });
  return t;
}
const io = { timeoutMs: 500, termination: '\n' };

describe('VXI-11 XDR parameter encoding', () => {
  it('create_link parameters for inst0', () => {
    expect(hex(encodeCreateLinkParms({ clientId: 0x1234, lockDevice: false, lockTimeout: 0, device: 'inst0' }))).toBe(
      '00001234' + '00000000' + '00000000' + '00000005' + '696e7374' + '30000000');
  });

  it('the whole create_link call, record marked, xid 1', () => {
    const args = encodeCreateLinkParms({ clientId: 0x1234, lockDevice: true, lockTimeout: 2000, device: 'inst0' });
    expect(hex(frameRecord(encodeCallMessage(1, DEVICE_CORE, 1, Proc.create_link, args)))).toBe(
      '80000040' +
      '00000001' + '00000000' + '00000002' + '000607af' + '00000001' + '0000000a' +
      '00000000' + '00000000' + '00000000' + '00000000' +
      '00001234' + '00000001' + '000007d0' + '00000005' + '696e737430000000');
  });

  it('device_write parameters', () => {
    expect(hex(encodeDeviceWriteParms({ lid: 7, ioTimeout: 500, lockTimeout: 0, flags: Flags.end, data: Buffer.from('*IDN?\n') }))).toBe(
      '00000007' + '000001f4' + '00000000' + '00000008' + '00000006' + '2a49444e3f0a' + '0000');
  });

  it('device_read parameters with a term char', () => {
    expect(hex(encodeDeviceReadParms({ lid: 7, requestSize: 4096, ioTimeout: 500, lockTimeout: 0, flags: Flags.termCharSet, termChar: 10 }))).toBe(
      '00000007' + '00001000' + '000001f4' + '00000000' + '00000080' + '0000000a');
  });

  it('device generic parameters (device_clear)', () => {
    expect(hex(encodeDeviceGenericParms({ lid: 7, flags: 0, lockTimeout: 0, ioTimeout: 500 }))).toBe(
      '00000007' + '00000000' + '00000000' + '000001f4');
  });
});

describe('VXI-11 error codes', () => {
  it.each([
    [1, 'Syntax error'], [3, 'Device not accessible'], [4, 'Invalid link identifier'], [5, 'Parameter error'],
    [6, 'Channel not established'], [8, 'Operation not supported'], [9, 'Out of resources'],
    [11, 'Device locked by another link'], [12, 'No lock held by this link'], [15, 'I/O timeout'],
    [17, 'I/O error'], [21, 'Invalid address'], [23, 'Abort'], [29, 'Channel already established'],
    [99, 'VXI-11 error 99'],
  ])('code %i is "%s"', (code, msg) => {
    expect(vxi11ErrorMessage(code)).toBe(msg);
  });
});

describe('VXI-11 transport against a fake instrument', () => {
  it('answers *IDN? through the portmapper and core channel', async () => {
    const tr = await open();
    await tr.write('*IDN?\n');
    expect(await tr.read(io)).toBe('LabFlow,FAKE-VXI,0,1.0\n');
    expect(fake!.portmapper.calls).toHaveLength(1);
    expect(fake!.log[0]).toMatchObject({ proc: 'create_link', lockDevice: false, device: 'inst0' });
    expect(fake!.log[1]).toMatchObject({ proc: 'device_write', lid: 7, flags: Flags.end, data: '*IDN?\n', ioTimeout: 500 });
    expect(fake!.log[2]).toMatchObject({ proc: 'device_read', lid: 7, requestSize: 4096, flags: Flags.termCharSet, termChar: 10 });
    expect(tr.link).toMatchObject({ lid: 7, maxRecvSize: 1024 });
  });

  it('uses the device name it is given', async () => {
    await open({}, { device: 'gpib0,5' });
    expect(fake!.log[0]).toMatchObject({ proc: 'create_link', device: 'gpib0,5' });
  });

  it('chunks writes to maxRecvSize with END only on the last chunk', async () => {
    const tr = await open({ maxRecvSize: 4 });
    await tr.write('ABCDEFGHIJ');
    const writes = fake!.log.filter((e) => e.proc === 'device_write');
    expect(writes.map((w) => [w.data, w.flags])).toEqual([['ABCD', 0], ['EFGH', 0], ['IJ', Flags.end]]);
  });

  it('resends what the device did not accept', async () => {
    const tr = await open({ acceptLimit: 3 });
    await tr.write('ABCDEFG');
    const writes = fake!.log.filter((e) => e.proc === 'device_write');
    expect(writes.map((w) => w.data)).toEqual(['ABCDEFG', 'DEFG', 'G']);
  });

  it('loops device_read until END for a long reply', async () => {
    const big = 'x'.repeat(10000);
    const tr = await open({ responses: { 'BIG?': big } });
    await tr.write('BIG?\n');
    expect(await tr.read({ timeoutMs: 500, termination: '' })).toBe(big);
    const reads = fake!.log.filter((e) => e.proc === 'device_read');
    expect(reads).toHaveLength(3);
    expect(reads[0]).toMatchObject({ flags: 0, requestSize: 4096 });
  });

  it('stops at the term char', async () => {
    const tr = await open({ responses: { 'TWO?': 'a\nb\n' } });
    await tr.write('TWO?\n');
    expect(await tr.read(io)).toBe('a\n');
    expect(await tr.read(io)).toBe('b\n');
  });

  it('keeps bytes above 0x7F intact', async () => {
    const block = '#15' + String.fromCharCode(0x00, 0x80, 0xff, 0x10, 0x7f) + '\n';
    const tr = await open({ responses: { 'CURV?': block } });
    await tr.write('CURV?\n');
    expect(await tr.read({ timeoutMs: 500, termination: '' })).toBe(block);
  });

  it('maps device error 15 to a timeout', async () => {
    const tr = await open();
    const err = await tr.read(io).catch((e) => e);
    expect(err).toBeInstanceOf(Vxi11Error);
    expect(err).toMatchObject({ code: 15, message: 'I/O timeout', timeout: true });
  });

  it('a silent device times out locally as I/O timeout', async () => {
    const tr = await open({ noReply: 'hang' }, { rpcGraceMs: 50 });
    const t0 = Date.now();
    const err = await tr.read({ timeoutMs: 100, termination: '\n' }).catch((e) => e);
    expect(err).toMatchObject({ code: 15, message: 'I/O timeout', timeout: true });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('maps error 11 to the locked message', async () => {
    const tr = await open({ writeError: 11 });
    await expect(tr.write('*RST\n')).rejects.toMatchObject({ code: 11, message: 'Device locked by another link', timeout: false });
  });

  it('create_link failure is reported', async () => {
    fake = await startFakeVxi11({ createLinkError: 3 });
    await expect(openVxi11({ host: '127.0.0.1', timeoutMs: 500, portmapperPort: fake.portmapper.port }))
      .rejects.toThrow('Device not accessible');
  });

  it('reports a host with no VXI-11 service', async () => {
    fake = await startFakeVxi11();
    const { startFakePortmapper } = await import('./fake-server');
    const empty = await startFakePortmapper({});
    await expect(openVxi11({ host: '127.0.0.1', timeoutMs: 500, portmapperPort: empty.port }))
      .rejects.toThrow('No VXI-11 service on 127.0.0.1');
    await empty.close();
  });

  it('skips the portmapper when a port is given', async () => {
    fake = await startFakeVxi11();
    t = await openVxi11({ host: '127.0.0.1', timeoutMs: 500, port: fake.core.port });
    expect(fake.portmapper.calls).toHaveLength(0);
    await t.write('*IDN?\n');
    expect(await t.read(io)).toContain('FAKE-VXI');
  });

  it('clear sends device_clear on the link', async () => {
    const tr = await open();
    await tr.write('*IDN?\n');
    await tr.clear();
    expect(fake!.log.at(-1)).toMatchObject({ proc: 'device_clear', lid: 7, ioTimeout: 500 });
    await expect(tr.read(io)).rejects.toMatchObject({ code: 15 });
  });

  it('close sends destroy_link and closes the socket', async () => {
    const tr = await open();
    await tr.close();
    expect(fake!.log.at(-1)).toEqual({ proc: 'destroy_link', lid: 7 });
    await expect(tr.write('x')).rejects.toThrow('Session closed');
    await tr.close(); // idempotent
  });

  it('abort during a blocked read settles in under 100 ms and closes the socket', async () => {
    const tr = await open({ noReply: 'hang' });
    const pending = tr.read({ timeoutMs: 5000, termination: '\n' });
    await new Promise((r) => setTimeout(r, 30));
    const t0 = Date.now();
    tr.abort();
    await expect(pending).rejects.toThrow('Aborted');
    expect(Date.now() - t0).toBeLessThan(100);
    await new Promise((r) => setTimeout(r, 50));
    expect(fake!.core.socketClosedAt.length).toBe(1);
    expect(fake!.core.socketClosedAt[0] - t0).toBeLessThan(100);
  });

  it('close during a blocked read settles in under 100 ms', async () => {
    const tr = await open({ noReply: 'hang' });
    const pending = tr.read({ timeoutMs: 5000, termination: '\n' }).catch((e) => e);
    await new Promise((r) => setTimeout(r, 30));
    const t0 = Date.now();
    await tr.close();
    expect(Date.now() - t0).toBeLessThan(100);
    expect(await pending).toMatchObject({ message: 'Aborted' });
  });

  it('an abort signal aborts the transport', async () => {
    const ac = new AbortController();
    const tr = await open({ noReply: 'hang' }, { signal: ac.signal });
    const pending = tr.read({ timeoutMs: 5000, termination: '\n' });
    const t0 = Date.now();
    ac.abort();
    await expect(pending).rejects.toThrow('Aborted');
    expect(Date.now() - t0).toBeLessThan(100);
  });
});

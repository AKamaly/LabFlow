import { afterEach, describe, expect, it } from 'vitest';
import { HislipError, openHislip, type HislipTransport } from './client';
import { MessageType as T } from './message';
import { startFakeHislip, type FakeHislip, type FakeHislipOptions } from './fake-server';

let fake: FakeHislip | undefined;
let t: HislipTransport | undefined;
afterEach(async () => {
  t?.abort();
  t = undefined;
  await fake?.close();
  fake = undefined;
});

async function open(opts: FakeHislipOptions = {}, extra: Partial<Parameters<typeof openHislip>[0]> = {}) {
  fake = await startFakeHislip(opts);
  t = await openHislip({ host: '127.0.0.1', port: fake.port, subAddress: 'hislip0', timeoutMs: 500, ...extra });
  return t;
}
const io = { timeoutMs: 500, termination: '\n' };
const sent = () => fake!.log.filter((m) => m.type === T.Data || m.type === T.DataEnd);
/** write() resolves once the bytes leave the socket, so wait for the fake to log them. */
async function arrived(n: number): Promise<void> {
  const t0 = Date.now();
  while (sent().length < n && Date.now() - t0 < 1000) await new Promise((r) => setTimeout(r, 2));
}

describe('HiSLIP transport against a fake instrument', () => {
  it('opens both channels in the IVI-6.1 order', async () => {
    const tr = await open();
    expect(fake!.log.map((m) => [m.channel, m.type])).toEqual([
      ['sync', T.Initialize], ['async', T.AsyncInitialize], ['async', T.AsyncMaximumMessageSize],
    ]);
    expect(fake!.log[0]).toMatchObject({ param: (0x0200 << 16) | 0x4c46, payload: 'hislip0' });
    expect(fake!.log[1]).toMatchObject({ param: 0x2a });
    expect(fake!.log[2].payload.length).toBe(8);
    expect(tr.session).toEqual({ sessionId: 0x2a, serverVersion: 0x0100, overlapped: false, serverVendor: 'FK', maxMessageSize: 1 << 20 });
  });

  it('answers *IDN?', async () => {
    const tr = await open();
    await tr.write('*IDN?\n');
    expect(await tr.read(io)).toBe('LabFlow,FAKE-HISLIP,0,1.0\n');
    expect(sent()).toEqual([{ channel: 'sync', type: T.DataEnd, control: 0, param: 0xffffff00, payload: '*IDN?\n' }]);
  });

  it('message ids start at 0xFFFFFF00, step by 2 and wrap', async () => {
    const tr = await open();
    for (let i = 0; i < 129; i++) await tr.write(`CMD${i}\n`);
    await tr.write('*IDN?\n');
    await tr.read(io);
    const ids = sent().map((m) => m.param);
    expect(ids.slice(0, 3)).toEqual([0xffffff00, 0xffffff02, 0xffffff04]);
    expect(ids[127]).toBe(0xfffffffe);
    expect(ids[128]).toBe(0);
    expect(ids[129]).toBe(2);
  });

  it('cuts a long write into Data messages and ends with DataEnd', async () => {
    const tr = await open({ maxMessageSize: 16 + 4 });
    await tr.write('ABCDEFGHIJ');
    await arrived(3);
    expect(sent().map((m) => [m.type, m.payload, m.param])).toEqual([
      [T.Data, 'ABCD', 0xffffff00], [T.Data, 'EFGH', 0xffffff02], [T.DataEnd, 'IJ', 0xffffff04],
    ]);
  });

  it('reads Data messages until DataEnd', async () => {
    const tr = await open({ replyChunk: 5 });
    await tr.write('*IDN?\n');
    expect(await tr.read(io)).toBe('LabFlow,FAKE-HISLIP,0,1.0\n');
  });

  it('sets RMT-delivered on the first message after a completed read', async () => {
    const tr = await open();
    await tr.write('*IDN?\n');
    await tr.read(io);
    await tr.write('A\n');
    await tr.write('B\n');
    await arrived(3);
    expect(sent().map((m) => m.control)).toEqual([0, 1, 0]);
  });

  it('keeps bytes above 0x7F intact', async () => {
    const block = '#15' + String.fromCharCode(0x00, 0x80, 0xff, 0x10, 0x7f) + '\n';
    const tr = await open({ responses: { 'CURV?': block } });
    await tr.write('CURV?\n');
    expect(await tr.read(io)).toBe(block);
  });

  it('maps Error to a plain message and stays usable', async () => {
    const tr = await open();
    await tr.write('ERR\n');
    const err = await tr.read(io).catch((e) => e);
    expect(err).toBeInstanceOf(HislipError);
    expect(err).toMatchObject({ message: 'Instrument error: Unrecognized message type (type 99)', fatal: false, timeout: false });
    await tr.write('*IDN?\n');
    expect(await tr.read(io)).toContain('FAKE-HISLIP');
  });

  it('maps FatalError to a plain message and ends the session', async () => {
    const tr = await open();
    await tr.write('FATAL\n');
    const err = await tr.read(io).catch((e) => e);
    expect(err).toMatchObject({ message: 'Connection ended by the instrument: Poorly formed message header', fatal: true });
    await expect(tr.write('*IDN?\n')).rejects.toThrow('Connection ended by the instrument: Poorly formed message header');
  });

  it('a refused Initialize is reported', async () => {
    fake = await startFakeHislip({ refuseInit: 4 });
    await expect(openHislip({ host: '127.0.0.1', port: fake.port, subAddress: 'hislip0', timeoutMs: 500 }))
      .rejects.toThrow('Connection ended by the instrument: Server refused connection due to maximum number of clients exceeded (busy)');
  });

  it('refuses a server that requires encryption at once', async () => {
    fake = await startFakeHislip({ initialEncryption: true });
    await expect(openHislip({ host: '127.0.0.1', port: fake.port, subAddress: 'hislip0', timeoutMs: 500 }))
      .rejects.toThrow('This instrument requires an encrypted HiSLIP connection, which LabFlow does not support yet');
  });

  it('a read with no reply times out', async () => {
    const tr = await open();
    const t0 = Date.now();
    const err = await tr.read({ timeoutMs: 80, termination: '\n' }).catch((e) => e);
    expect(err).toMatchObject({ message: 'I/O timeout', timeout: true });
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it('device clear runs over the async channel and resets message ids', async () => {
    const tr = await open();
    await tr.write('A\n');
    await tr.write('B\n');
    await tr.clear();
    await tr.write('C\n');
    await arrived(3);
    const tail = fake!.log.slice(-4).map((m) => [m.channel, m.type]);
    expect(tail).toEqual([['sync', T.DataEnd], ['async', T.AsyncDeviceClear], ['sync', T.DeviceClearComplete], ['sync', T.DataEnd]]);
    expect(sent().map((m) => m.param)).toEqual([0xffffff00, 0xffffff02, 0xffffff00]);
  });

  it('clear drops a reply that was not read', async () => {
    const tr = await open();
    await tr.write('*IDN?\n');
    await new Promise((r) => setTimeout(r, 20));
    await tr.clear();
    await expect(tr.read({ timeoutMs: 60, termination: '\n' })).rejects.toMatchObject({ timeout: true });
  });

  it('abort during a blocked read settles in under 100 ms and closes both sockets', async () => {
    const tr = await open();
    const pending = tr.read({ timeoutMs: 5000, termination: '\n' });
    await new Promise((r) => setTimeout(r, 30));
    const t0 = Date.now();
    tr.abort();
    await expect(pending).rejects.toThrow('Aborted');
    expect(Date.now() - t0).toBeLessThan(100);
    await new Promise((r) => setTimeout(r, 50));
    expect(fake!.socketClosedAt).toHaveLength(2);
    for (const at of fake!.socketClosedAt) expect(at - t0).toBeLessThan(100);
  });

  it('an abort signal aborts the transport', async () => {
    const ac = new AbortController();
    const tr = await open({}, { signal: ac.signal });
    const pending = tr.read({ timeoutMs: 5000, termination: '\n' });
    const t0 = Date.now();
    ac.abort();
    await expect(pending).rejects.toThrow('Aborted');
    expect(Date.now() - t0).toBeLessThan(100);
  });

  it('close ends both channels and later calls fail', async () => {
    const tr = await open();
    await tr.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(fake!.socketClosedAt).toHaveLength(2);
    await expect(tr.write('x')).rejects.toThrow('Session closed');
    await tr.close();
  });

  it('close during a blocked read settles in under 100 ms', async () => {
    const tr = await open();
    const pending = tr.read({ timeoutMs: 5000, termination: '\n' }).catch((e) => e);
    await new Promise((r) => setTimeout(r, 30));
    const t0 = Date.now();
    await tr.close();
    expect(Date.now() - t0).toBeLessThan(100);
    expect(await pending).toMatchObject({ message: 'Aborted' });
  });

  it('nothing listening gives a plain message', async () => {
    fake = await startFakeHislip();
    const port = fake.port;
    await fake.close();
    fake = undefined;
    await expect(openHislip({ host: '127.0.0.1', port, subAddress: 'hislip0', timeoutMs: 500 }))
      .rejects.toThrow(`Cannot connect to 127.0.0.1:${port} (ECONNREFUSED)`);
  });
});

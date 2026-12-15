// The TCP and UDP nodes end to end on local sockets, and run cleanup closing what a run left open.
import { describe, expect, it } from 'vitest';
import { closeRunHandles, openHandleCount } from './handles';
import { runAsync } from './test-helpers';

describe('TCP nodes', () => {
  it('listen, connect, wait, write and read both ways, then close', async () => {
    const ctx = { runId: 'raw-1' };
    const l = await runAsync('tcp.listen', { port: 0 }, {}, ctx);
    expect(l.port).toBeGreaterThan(0);
    const c = await runAsync('tcp.open', { host: '127.0.0.1', port: l.port }, {}, ctx);
    const w = await runAsync('tcp.wait', { listener: l.listener, timeoutMs: 1000 }, {}, ctx);
    expect(w.timedOut).toBe(false);
    expect(w.remote).toMatch(/^127\.0\.0\.1:\d+$/);

    await runAsync('tcp.write', { connection: c.connection, text: 'MEAS?\n' }, {}, ctx);
    const line = await runAsync('tcp.read', { connection: w.connection, timeoutMs: 1000 }, {}, ctx);
    expect(line).toMatchObject({ text: 'MEAS?', timedOut: false, closed: false });

    await runAsync('tcp.write', { connection: w.connection, text: '#', bytes: [3, 0, 10, 255] }, {}, ctx);
    const bytes = await runAsync('tcp.read', { connection: c.connection, count: 5, timeoutMs: 1000 }, { mode: 'bytes' }, ctx);
    expect(bytes.bytes).toEqual([0x23, 3, 0, 10, 255]);

    const none = await runAsync('tcp.read', { connection: c.connection, timeoutMs: 20 }, { mode: 'immediate' }, ctx);
    expect(none).toMatchObject({ timedOut: true, bytes: [], text: '' });

    await runAsync('tcp.close', { connection: w.connection }, {}, ctx);
    const closed = await runAsync('tcp.read', { connection: c.connection, timeoutMs: 1000 }, {}, ctx);
    expect(closed.closed).toBe(true);
    await runAsync('tcp.close', { connection: c.connection }, {}, ctx);
    await runAsync('tcp.close', { connection: c.connection }, {}, ctx);   // twice is harmless
    await runAsync('tcp.close', { connection: l.listener }, {}, ctx);
    await expect(runAsync('tcp.write', { connection: c.connection, text: 'x' }, {}, ctx)).rejects.toThrow('This TCP connection is not open.');
  });

  it('wait on listener times out with an empty connection', async () => {
    const ctx = { runId: 'raw-2' };
    const l = await runAsync('tcp.listen', {}, {}, ctx);
    const w = await runAsync('tcp.wait', { listener: l.listener, timeoutMs: 20 }, {}, ctx);
    expect(w).toMatchObject({ timedOut: true, connection: '', remote: '' });
    await closeRunHandles('raw-2');
  });

  it('a run ending closes the sockets it opened', async () => {
    const before = openHandleCount();
    const ctx = { runId: 'raw-3' };
    const l = await runAsync('tcp.listen', {}, {}, ctx);
    await runAsync('tcp.open', { host: '127.0.0.1', port: l.port }, {}, ctx);
    await runAsync('udp.open', { host: '127.0.0.1' }, {}, ctx);
    expect(openHandleCount()).toBe(before + 3);
    await closeRunHandles('raw-3');
    expect(openHandleCount()).toBe(before);
  });

  it('bad ports and hosts are clear errors', async () => {
    await expect(runAsync('tcp.open', { host: '127.0.0.1', port: 70000 }, {}, { runId: 'raw-4' })).rejects.toThrow('Port 70000 is out of range (1 to 65535).');
    await expect(runAsync('tcp.open', { host: ' ', port: 80 }, {}, { runId: 'raw-4' })).rejects.toThrow('TCP Open Connection needs a host.');
  });
});

describe('UDP nodes', () => {
  it('open two sockets, write from one, read on the other with the sender address', async () => {
    const ctx = { runId: 'raw-5' };
    const a = await runAsync('udp.open', { host: '127.0.0.1' }, {}, ctx);
    const b = await runAsync('udp.open', { host: '127.0.0.1' }, {}, ctx);
    await runAsync('udp.write', { udp: a.udp, host: '127.0.0.1', port: b.port, text: 'T=', bytes: [0xff] }, {}, ctx);
    const r = await runAsync('udp.read', { udp: b.udp, timeoutMs: 1000 }, {}, ctx);
    expect(r).toMatchObject({ bytes: [0x54, 0x3d, 0xff], host: '127.0.0.1', port: a.port, timedOut: false });
    const none = await runAsync('udp.read', { udp: b.udp, timeoutMs: 20 }, {}, ctx);
    expect(none).toMatchObject({ timedOut: true, bytes: [], port: 0 });
    await runAsync('udp.close', { udp: a.udp }, {}, ctx);
    await runAsync('udp.close', { udp: b.udp }, {}, ctx);
  });
});

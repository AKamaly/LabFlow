import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AcceptStat, PMAP_PROG, RecordAssembler, RpcClient, decodeCall, decodeReply, encodeAcceptedReply,
  encodeCallMessage, frameRecord, getPort,
} from './rpc';
import { concatBytes, encodeU32 } from './xdr';
import { startFakePortmapper, type FakeServer } from './fake-server';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const closers: Array<() => Promise<void>> = [];
afterEach(async () => { while (closers.length) await closers.pop()!(); });

describe('ONC RPC messages', () => {
  it('encodes a call with AUTH_NONE credentials and verifier', () => {
    const msg = encodeCallMessage(0x11223344, 100000, 2, 3, encodeU32(9));
    expect(hex(msg)).toBe(
      '11223344' + '00000000' + '00000002' + '000186a0' + '00000002' + '00000003' +
      '00000000' + '00000000' + '00000000' + '00000000' + '00000009');
  });

  it('frames a record with the last-fragment bit', () => {
    expect(hex(frameRecord(new Uint8Array([1, 2, 3, 4])))).toBe('80000004' + '01020304');
  });

  it('splits a long record into fragments', () => {
    const out = frameRecord(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 4);
    expect(hex(out)).toBe('00000004' + '01020304' + '80000004' + '05060708');
  });

  it('reassembles fragments that arrive in odd pieces', () => {
    const a = new RecordAssembler();
    const wire = Buffer.concat([
      frameRecord(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 4),
      frameRecord(new Uint8Array([9])),
    ]);
    const got: number[][] = [];
    for (let i = 0; i < wire.length; i += 3) for (const r of a.push(wire.subarray(i, i + 3))) got.push(Array.from(r));
    expect(got).toEqual([[1, 2, 3, 4, 5, 6, 7, 8], [9]]);
  });

  it('refuses an oversized record', () => {
    const a = new RecordAssembler(16);
    expect(() => a.push(Buffer.from('80001000', 'hex'))).toThrow('RPC record too large');
  });

  it('round-trips call and accepted reply', () => {
    const call = decodeCall(encodeCallMessage(5, 0x0607af, 1, 10, encodeU32(42)));
    expect(call).toMatchObject({ xid: 5, prog: 0x0607af, vers: 1, proc: 10 });
    expect(call.args.u32()).toBe(42);
    const reply = decodeReply(encodeAcceptedReply(5, AcceptStat.SUCCESS, encodeU32(77)));
    expect(reply.xid).toBe(5);
    if ('error' in reply) throw new Error(reply.error);
    expect(reply.result.u32()).toBe(77);
  });

  it.each([
    [AcceptStat.PROG_UNAVAIL, 'RPC program unavailable'],
    [AcceptStat.PROC_UNAVAIL, 'RPC procedure unavailable'],
    [AcceptStat.GARBAGE_ARGS, 'RPC server could not decode the arguments'],
    [AcceptStat.SYSTEM_ERR, 'RPC server system error'],
  ])('maps accept_stat %i', (stat, error) => {
    expect(decodeReply(encodeAcceptedReply(1, stat))).toEqual({ xid: 1, error });
  });

  it('maps PROG_MISMATCH with the version range', () => {
    const msg = concatBytes([encodeAcceptedReply(1, AcceptStat.PROG_MISMATCH), encodeU32(2), encodeU32(3)]);
    expect(decodeReply(msg)).toEqual({ xid: 1, error: 'RPC program version not supported (server has 2 to 3)' });
  });

  it('maps a denied reply', () => {
    // xid, REPLY, MSG_DENIED, AUTH_ERROR, AUTH_TOOWEAK
    const msg = concatBytes([encodeU32(4), encodeU32(1), encodeU32(1), encodeU32(1), encodeU32(5)]);
    expect(decodeReply(msg)).toEqual({ xid: 4, error: 'RPC call denied: authentication error 5' });
  });
});

describe('RpcClient', () => {
  async function rawServer(onData: (sock: net.Socket, record: Uint8Array) => void): Promise<number> {
    const srv = net.createServer((sock) => {
      const asm = new RecordAssembler();
      sock.on('data', (d) => { for (const r of asm.push(d)) onData(sock, r); });
      sock.on('error', () => {});
    });
    await new Promise<void>((res) => srv.listen(0, '127.0.0.1', res));
    closers.push(() => new Promise((res) => srv.close(() => res())));
    return (srv.address() as net.AddressInfo).port;
  }

  it('matches replies to calls by xid even out of order', async () => {
    const held: Array<[net.Socket, number, number]> = [];
    const port = await rawServer((sock, rec) => {
      const c = decodeCall(rec);
      held.push([sock, c.xid, c.args.u32()]);
      if (held.length === 2) for (const [s, xid, v] of held.reverse()) s.write(frameRecord(encodeAcceptedReply(xid, 0, encodeU32(v * 10))));
    });
    const rpc = await RpcClient.connect('127.0.0.1', port, { timeoutMs: 1000 });
    closers.push(() => rpc.close());
    const [a, b] = await Promise.all([
      rpc.call(1, 1, 1, encodeU32(1), 1000),
      rpc.call(1, 1, 1, encodeU32(2), 1000),
    ]);
    expect([a.u32(), b.u32()]).toEqual([10, 20]);
  });

  it('times out a call the server never answers', async () => {
    const port = await rawServer(() => {});
    const rpc = await RpcClient.connect('127.0.0.1', port, { timeoutMs: 1000 });
    closers.push(() => rpc.close());
    await expect(rpc.call(1, 1, 1, new Uint8Array(), 50)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(rpc.busy).toBe(false);
  });

  it('rejects pending calls at once when destroyed', async () => {
    const port = await rawServer(() => {});
    const rpc = await RpcClient.connect('127.0.0.1', port, { timeoutMs: 1000 });
    const p = rpc.call(1, 1, 1, new Uint8Array(), 5000);
    expect(rpc.busy).toBe(true);
    const t0 = Date.now();
    rpc.destroy();
    await expect(p).rejects.toThrow('Aborted');
    expect(Date.now() - t0).toBeLessThan(100);
  });

  it('gives a plain message when nothing listens', async () => {
    const srv = net.createServer();
    await new Promise<void>((res) => srv.listen(0, '127.0.0.1', res));
    const port = (srv.address() as net.AddressInfo).port;
    await new Promise<void>((res) => srv.close(() => res()));
    await expect(RpcClient.connect('127.0.0.1', port, { timeoutMs: 1000 }))
      .rejects.toThrow(`Cannot connect to 127.0.0.1:${port} (ECONNREFUSED)`);
  });
});

describe('getPort', () => {
  let pm: FakeServer;
  it('asks the portmapper for the VXI-11 core channel', async () => {
    pm = await startFakePortmapper({ [`${0x0607af}/1/6`]: 4321 });
    closers.push(() => pm.close());
    expect(await getPort('127.0.0.1', 0x0607af, 1, { port: pm.port, timeoutMs: 1000 })).toBe(4321);
    expect(pm.calls).toEqual([{ prog: PMAP_PROG, vers: 2, proc: 3, args: [0x0607af, 1, 6, 0] }]);
  });

  it('returns 0 for an unregistered program', async () => {
    pm = await startFakePortmapper({});
    closers.push(() => pm.close());
    expect(await getPort('127.0.0.1', 0x0607af, 1, { port: pm.port, timeoutMs: 1000 })).toBe(0);
  });
});

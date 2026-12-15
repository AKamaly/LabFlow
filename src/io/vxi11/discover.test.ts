import dgram from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import { probeVxi11 } from './discover';
import { decodeCall, encodeAcceptedReply } from './rpc';
import { encodeU32 } from './xdr';

const sockets: dgram.Socket[] = [];
afterEach(() => { while (sockets.length) sockets.pop()!.close(); });

async function fakeUdpPortmapper(answer: number, seen: number[][] = []): Promise<number> {
  const s = dgram.createSocket('udp4');
  sockets.push(s);
  s.on('message', (msg, rinfo) => {
    const c = decodeCall(msg);
    seen.push([c.prog, c.vers, c.proc, c.args.u32(), c.args.u32(), c.args.u32(), c.args.u32()]);
    s.send(encodeAcceptedReply(c.xid, 0, encodeU32(answer)), rinfo.port, rinfo.address);
  });
  await new Promise<void>((res) => s.bind(0, '127.0.0.1', () => res()));
  return s.address().port;
}

describe('probeVxi11', () => {
  it('lists hosts whose portmapper knows the VXI-11 core channel', async () => {
    const seen: number[][] = [];
    const port = await fakeUdpPortmapper(1024, seen);
    const found = await probeVxi11({ broadcast: '127.0.0.1', port, timeoutMs: 150 });
    expect(found).toEqual(['TCPIP0::127.0.0.1::inst0::INSTR']);
    expect(seen).toEqual([[100000, 2, 3, 0x0607af, 1, 6, 0]]);
  });

  it('skips hosts that answer port 0', async () => {
    const port = await fakeUdpPortmapper(0);
    expect(await probeVxi11({ broadcast: '127.0.0.1', port, timeoutMs: 150 })).toEqual([]);
  });

  it('settles at once when aborted', async () => {
    const ac = new AbortController();
    const p = probeVxi11({ broadcast: '127.0.0.1', port: 9, timeoutMs: 5000, signal: ac.signal });
    const t0 = Date.now();
    ac.abort();
    expect(await p).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(100);
  });
});

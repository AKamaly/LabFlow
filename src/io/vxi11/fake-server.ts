// Test support: a fake portmapper and a fake VXI-11 core channel on localhost.
// Not used by the app. The fake decodes parameters with its own code so the
// client's encoders are checked against an independent reading of the spec.

import net from 'node:net';
import { AcceptStat, PMAP_PROG, RecordAssembler, decodeCall, encodeAcceptedReply, frameRecord, type DecodedCall } from './rpc';
import { concatBytes, encodeI32, encodeOpaque, encodeU32 } from './xdr';

export interface FakeServer {
  port: number;
  calls: Array<{ prog: number; vers: number; proc: number; args: unknown }>;
  /** Times (Date.now()) at which client sockets closed. */
  socketClosedAt: number[];
  close(): Promise<void>;
}

type Handler = (call: DecodedCall) => { results?: Uint8Array; stat?: number; args?: unknown } | null | Promise<{ results?: Uint8Array; stat?: number; args?: unknown } | null>;

export async function startRpcServer(handler: Handler): Promise<FakeServer> {
  const sockets = new Set<net.Socket>();
  const server: FakeServer = { port: 0, calls: [], socketClosedAt: [], close: async () => {} };
  const srv = net.createServer((sock) => {
    sockets.add(sock);
    const asm = new RecordAssembler();
    sock.on('error', () => {});
    sock.on('close', () => { sockets.delete(sock); server.socketClosedAt.push(Date.now()); });
    sock.on('data', async (d) => {
      for (const rec of asm.push(d)) {
        const call = decodeCall(rec);
        const out = await handler(call);
        server.calls.push({ prog: call.prog, vers: call.vers, proc: call.proc, args: out?.args });
        if (out && !sock.destroyed) sock.write(frameRecord(encodeAcceptedReply(call.xid, out.stat ?? AcceptStat.SUCCESS, out.results)));
      }
    });
  });
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', res));
  server.port = (srv.address() as net.AddressInfo).port;
  server.close = () => new Promise((res) => {
    for (const s of sockets) s.destroy();
    srv.close(() => res());
  });
  return server;
}

/** map keys are `${prog}/${vers}/${protocol}`. */
export function startFakePortmapper(map: Record<string, number>): Promise<FakeServer> {
  return startRpcServer((c) => {
    if (c.prog !== PMAP_PROG || c.proc !== 3) return { stat: AcceptStat.PROC_UNAVAIL };
    const args = [c.args.u32(), c.args.u32(), c.args.u32(), c.args.u32()];
    return { results: encodeU32(map[`${args[0]}/${args[1]}/${args[2]}`] ?? 0), args };
  });
}

export interface FakeVxi11Options {
  /** Command text (trimmed) to reply text. `*IDN?` is answered by default. */
  responses?: Record<string, string>;
  maxRecvSize?: number;
  /** A read with nothing queued: 'timeout' answers error 15, 'hang' never answers. */
  noReply?: 'timeout' | 'hang';
  writeError?: number;
  createLinkError?: number;
  /** Accept at most this many bytes per device_write (tests partial writes). */
  acceptLimit?: number;
}

export interface FakeVxi11 {
  portmapper: FakeServer;
  core: FakeServer;
  log: Array<Record<string, unknown>>;
  close(): Promise<void>;
}

const PROC_NAMES: Record<number, string> = { 10: 'create_link', 11: 'device_write', 12: 'device_read', 15: 'device_clear', 23: 'destroy_link' };

export async function startFakeVxi11(opts: FakeVxi11Options = {}): Promise<FakeVxi11> {
  const responses: Record<string, string> = { '*IDN?': 'LabFlow,FAKE-VXI,0,1.0\n', ...opts.responses };
  const log: Array<Record<string, unknown>> = [];
  const links = new Map<number, { input: string; output: string }>();
  let nextLid = 7;
  const err = (code: number) => encodeI32(code);

  const core = await startRpcServer((c) => {
    const a = c.args;
    const name = PROC_NAMES[c.proc] ?? `proc${c.proc}`;
    if (c.prog !== 0x0607af || c.vers !== 1) return { stat: AcceptStat.PROG_UNAVAIL };
    switch (c.proc) {
      case 10: {
        const p = { proc: name, clientId: a.i32(), lockDevice: a.bool(), lockTimeout: a.u32(), device: a.string() };
        log.push(p);
        if (opts.createLinkError) return { results: concatBytes([err(opts.createLinkError), encodeI32(0), encodeU32(0), encodeU32(0)]) };
        const lid = nextLid++;
        links.set(lid, { input: '', output: '' });
        return { results: concatBytes([err(0), encodeI32(lid), encodeU32(0), encodeU32(opts.maxRecvSize ?? 1024)]) };
      }
      case 11: {
        const p = { proc: name, lid: a.i32(), ioTimeout: a.u32(), lockTimeout: a.u32(), flags: a.i32(), data: Buffer.from(a.opaque()).toString('latin1') };
        log.push(p);
        if (opts.writeError) return { results: concatBytes([err(opts.writeError), encodeU32(0)]) };
        const link = links.get(p.lid);
        if (!link) return { results: concatBytes([err(4), encodeU32(0)]) };
        const take = opts.acceptLimit ? p.data.slice(0, opts.acceptLimit) : p.data;
        link.input += take;
        if (take.length === p.data.length && p.flags & 0x08) {
          const cmd = link.input.trim();
          link.input = '';
          if (responses[cmd] !== undefined) link.output += responses[cmd];
        }
        return { results: concatBytes([err(0), encodeU32(take.length)]) };
      }
      case 12: {
        const p = { proc: name, lid: a.i32(), requestSize: a.u32(), ioTimeout: a.u32(), lockTimeout: a.u32(), flags: a.i32(), termChar: a.i32() };
        log.push(p);
        const link = links.get(p.lid);
        if (!link) return { results: concatBytes([err(4), encodeI32(0), encodeOpaque(new Uint8Array())]) };
        if (!link.output) {
          if (opts.noReply === 'hang') return null;
          return { results: concatBytes([err(15), encodeI32(0), encodeOpaque(new Uint8Array())]) };
        }
        let n = Math.min(p.requestSize, link.output.length);
        let reason = 0;
        if (p.flags & 0x80) {
          const at = link.output.indexOf(String.fromCharCode(p.termChar));
          if (at >= 0 && at < n) { n = at + 1; reason |= 2; }
        }
        const chunk = link.output.slice(0, n);
        link.output = link.output.slice(n);
        if (!link.output) reason |= 4;
        else if (!(reason & 2)) reason |= 1;
        return { results: concatBytes([err(0), encodeI32(reason), encodeOpaque(Buffer.from(chunk, 'latin1'))]) };
      }
      case 15: {
        const p = { proc: name, lid: a.i32(), flags: a.i32(), lockTimeout: a.u32(), ioTimeout: a.u32() };
        log.push(p);
        const link = links.get(p.lid);
        if (link) { link.input = ''; link.output = ''; }
        return { results: err(link ? 0 : 4) };
      }
      case 23: {
        const p = { proc: name, lid: a.i32() };
        log.push(p);
        const ok = links.delete(p.lid);
        return { results: err(ok ? 0 : 4) };
      }
      default:
        log.push({ proc: name });
        return { stat: AcceptStat.PROC_UNAVAIL };
    }
  });
  const portmapper = await startFakePortmapper({ [`${0x0607af}/1/6`]: core.port });
  return {
    portmapper,
    core,
    log,
    close: async () => { await core.close(); await portmapper.close(); },
  };
}

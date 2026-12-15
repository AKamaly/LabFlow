// ONC RPC version 2 (RFC 5531) over TCP with record marking, plus the portmapper
// GETPORT call (program 100000, version 2). Only AUTH_NONE is used.

import net from 'node:net';
import { Reader, concatBytes, encodeU32 } from './xdr';

export const RPC_VERSION = 2;
export const MSG_CALL = 0;
export const MSG_REPLY = 1;
export const AUTH_NONE = 0;

export const PMAP_PORT = 111;
export const PMAP_PROG = 100000;
export const PMAP_VERS = 2;
export const PMAPPROC_GETPORT = 3;
export const IPPROTO_TCP = 6;
export const IPPROTO_UDP = 17;

export const AcceptStat = {
  SUCCESS: 0,
  PROG_UNAVAIL: 1,
  PROG_MISMATCH: 2,
  PROC_UNAVAIL: 3,
  GARBAGE_ARGS: 4,
  SYSTEM_ERR: 5,
} as const;

const LAST_FRAGMENT = 0x80000000;
const DEFAULT_MAX_RECORD = 64 * 1024 * 1024;

/** An RPC call message header with AUTH_NONE credentials and verifier, followed by args. */
export function encodeCallMessage(xid: number, prog: number, vers: number, proc: number, args: Uint8Array): Uint8Array {
  return concatBytes([
    encodeU32(xid), encodeU32(MSG_CALL), encodeU32(RPC_VERSION),
    encodeU32(prog), encodeU32(vers), encodeU32(proc),
    encodeU32(AUTH_NONE), encodeU32(0), // cred
    encodeU32(AUTH_NONE), encodeU32(0), // verf
    args,
  ]);
}

/** Server side: an accepted reply with AUTH_NONE verifier. Results follow only for SUCCESS. */
export function encodeAcceptedReply(xid: number, acceptStat: number, results: Uint8Array = new Uint8Array()): Uint8Array {
  return concatBytes([
    encodeU32(xid), encodeU32(MSG_REPLY), encodeU32(0 /* MSG_ACCEPTED */),
    encodeU32(AUTH_NONE), encodeU32(0),
    encodeU32(acceptStat), results,
  ]);
}

export interface DecodedCall { xid: number; prog: number; vers: number; proc: number; args: Reader }

/** Server side: decode a call message. Credentials and verifier are skipped. */
export function decodeCall(msg: Uint8Array): DecodedCall {
  const r = new Reader(msg);
  const xid = r.u32();
  if (r.u32() !== MSG_CALL) throw new Error('Not an RPC call');
  if (r.u32() !== RPC_VERSION) throw new Error('Unsupported RPC version');
  const prog = r.u32();
  const vers = r.u32();
  const proc = r.u32();
  r.u32(); r.opaque(); // cred
  r.u32(); r.opaque(); // verf
  return { xid, prog, vers, proc, args: r };
}

export type DecodedReply = { xid: number; result: Reader } | { xid: number; error: string };

export function decodeReply(msg: Uint8Array): DecodedReply {
  const r = new Reader(msg);
  const xid = r.u32();
  if (r.u32() !== MSG_REPLY) return { xid, error: 'RPC message is not a reply' };
  const replyStat = r.u32();
  if (replyStat === 1) {
    const reject = r.u32();
    if (reject === 0) return { xid, error: `RPC version mismatch (server has ${r.u32()} to ${r.u32()})` };
    return { xid, error: `RPC call denied: authentication error ${r.u32()}` };
  }
  r.u32(); r.opaque(); // verf
  const stat = r.u32();
  switch (stat) {
    case AcceptStat.SUCCESS: return { xid, result: r };
    case AcceptStat.PROG_UNAVAIL: return { xid, error: 'RPC program unavailable' };
    case AcceptStat.PROG_MISMATCH: return { xid, error: `RPC program version not supported (server has ${r.u32()} to ${r.u32()})` };
    case AcceptStat.PROC_UNAVAIL: return { xid, error: 'RPC procedure unavailable' };
    case AcceptStat.GARBAGE_ARGS: return { xid, error: 'RPC server could not decode the arguments' };
    case AcceptStat.SYSTEM_ERR: return { xid, error: 'RPC server system error' };
    default: return { xid, error: `RPC call failed (accept status ${stat})` };
  }
}

/** Record marking (RFC 5531 section 11): each fragment has a 4-byte header, top bit = last fragment. */
export function frameRecord(msg: Uint8Array, maxFragment = 0x7fffffff): Uint8Array {
  const parts: Uint8Array[] = [];
  let off = 0;
  do {
    const n = Math.min(maxFragment, msg.length - off);
    const last = off + n >= msg.length;
    parts.push(encodeU32((last ? LAST_FRAGMENT : 0) + n), msg.subarray(off, off + n));
    off += n;
  } while (off < msg.length);
  return concatBytes(parts);
}

/** Reassembles record-marked TCP stream bytes into whole RPC messages. */
export class RecordAssembler {
  private buf: Buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private size = 0;

  constructor(private readonly maxRecord = DEFAULT_MAX_RECORD) {}

  push(chunk: Uint8Array): Uint8Array[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out: Uint8Array[] = [];
    for (;;) {
      if (this.buf.length < 4) break;
      const head = this.buf.readUInt32BE(0);
      const len = head & 0x7fffffff;
      if (this.size + len > this.maxRecord) throw new Error('RPC record too large');
      if (this.buf.length < 4 + len) break;
      this.fragments.push(this.buf.subarray(4, 4 + len));
      this.size += len;
      this.buf = this.buf.subarray(4 + len);
      if (head & LAST_FRAGMENT) {
        out.push(Buffer.concat(this.fragments));
        this.fragments = [];
        this.size = 0;
      }
    }
    return out;
  }
}

export function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

export function timeoutError(message: string): Error {
  const e = new Error(message);
  e.name = 'TimeoutError';
  return e;
}

/** Opens a TCP connection with a deadline and an optional abort signal. */
export function connectTcp(host: string, port: number, timeoutMs: number, signal?: AbortSignal): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const sock = net.connect({ host, port });
    const done = (err?: Error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      sock.off('connect', onConnect);
      sock.off('error', onError);
      if (err) { sock.destroy(); reject(err); } else resolve(sock);
    };
    const onConnect = () => { sock.setNoDelay(true); done(); };
    const onError = (e: NodeJS.ErrnoException) => done(new Error(`Cannot connect to ${host}:${port} (${e.code ?? e.message})`));
    const onAbort = () => done(abortError());
    const timer = setTimeout(() => done(timeoutError(`No answer from ${host}:${port} within ${timeoutMs} ms`)), timeoutMs);
    sock.once('connect', onConnect);
    sock.once('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

interface Pending { resolve: (r: Reader) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

/** One TCP connection carrying RPC calls; replies are matched to calls by xid. */
export class RpcClient {
  private xid: number;
  private readonly pending = new Map<number, Pending>();
  private readonly asm = new RecordAssembler();
  private closedWith: Error | null = null;

  private constructor(private readonly sock: net.Socket, readonly host: string, readonly port: number) {
    this.xid = (Math.random() * 0x7fffffff) >>> 0;
    sock.on('data', (d) => this.onData(d));
    sock.on('error', (e) => this.fail(new Error(`Connection to ${host}:${port} failed (${(e as NodeJS.ErrnoException).code ?? e.message})`)));
    sock.on('close', () => this.fail(new Error(`Connection to ${host}:${port} closed`)));
  }

  static async connect(host: string, port: number, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<RpcClient> {
    return new RpcClient(await connectTcp(host, port, opts.timeoutMs, opts.signal), host, port);
  }

  /** True while any call waits for its reply. */
  get busy(): boolean {
    return this.pending.size > 0;
  }

  get closed(): boolean {
    return this.closedWith !== null;
  }

  call(prog: number, vers: number, proc: number, args: Uint8Array, timeoutMs: number): Promise<Reader> {
    if (this.closedWith) return Promise.reject(this.closedWith);
    const xid = this.xid = (this.xid + 1) >>> 0;
    return new Promise<Reader>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(xid);
        reject(timeoutError(`RPC call timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(xid, { resolve, reject, timer });
      this.sock.write(frameRecord(encodeCallMessage(xid, prog, vers, proc, args)));
    });
  }

  private onData(d: Buffer): void {
    let records: Uint8Array[];
    try {
      records = this.asm.push(d);
    } catch (e) {
      this.destroy(e as Error);
      return;
    }
    for (const rec of records) {
      let reply: DecodedReply;
      try {
        reply = decodeReply(rec);
      } catch {
        continue; // malformed reply; the waiting call will time out
      }
      const p = this.pending.get(reply.xid);
      if (!p) continue; // late reply to a call that already timed out
      this.pending.delete(reply.xid);
      clearTimeout(p.timer);
      if ('error' in reply) p.reject(new Error(reply.error));
      else p.resolve(reply.result);
    }
  }

  private fail(err: Error): void {
    if (!this.closedWith) this.closedWith = err;
    for (const [xid, p] of this.pending) {
      clearTimeout(p.timer);
      this.pending.delete(xid);
      p.reject(err);
    }
  }

  /** Destroys the socket now and rejects every pending call (abort path). */
  destroy(reason: Error = abortError()): void {
    this.fail(reason);
    this.sock.destroy();
  }

  /** Ends the connection; pending calls are rejected. */
  close(): Promise<void> {
    if (this.sock.destroyed) { this.fail(new Error('Session closed')); return Promise.resolve(); }
    return new Promise((resolve) => {
      this.fail(new Error('Session closed'));
      const t = setTimeout(() => { this.sock.destroy(); resolve(); }, 200);
      this.sock.once('close', () => { clearTimeout(t); resolve(); });
      this.sock.end();
    });
  }
}

/** Portmapper GETPORT over TCP. Returns 0 when the program is not registered. */
export async function getPort(
  host: string,
  prog = 0x0607af,
  vers = 1,
  opts: { port?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<number> {
  const timeoutMs = opts.timeoutMs ?? 3000;
  const rpc = await RpcClient.connect(host, opts.port ?? PMAP_PORT, { timeoutMs, signal: opts.signal });
  const onAbort = () => rpc.destroy();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const args = concatBytes([encodeU32(prog), encodeU32(vers), encodeU32(IPPROTO_TCP), encodeU32(0)]);
    const r = await rpc.call(PMAP_PROG, PMAP_VERS, PMAPPROC_GETPORT, args, timeoutMs);
    return r.u32();
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    await rpc.close();
  }
}

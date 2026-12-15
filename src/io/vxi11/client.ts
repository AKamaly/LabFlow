// VXI-11 (TCP/IP Instrument Protocol) client over ONC RPC.
// Core channel: program 0x0607AF version 1, located through the portmapper on port 111.
// Implements the shared Transport contract plus abort() for the session pool.

import type { Transport } from '../contracts';
import { RpcClient, abortError, getPort } from './rpc';
import { Reader, concatBytes, encodeBool, encodeI32, encodeOpaque, encodeString, encodeU32 } from './xdr';

export const DEVICE_CORE = 0x0607af;
export const DEVICE_CORE_VERSION = 1;
export const DEVICE_ASYNC = 0x0607b0;
export const DEVICE_INTR = 0x0607b1;

export const Proc = {
  create_link: 10,
  device_write: 11,
  device_read: 12,
  device_readstb: 13,
  device_trigger: 14,
  device_clear: 15,
  device_remote: 16,
  device_local: 17,
  device_lock: 18,
  device_unlock: 19,
  device_enable_srq: 20,
  device_docmd: 22,
  destroy_link: 23,
  create_intr_chan: 25,
  destroy_intr_chan: 26,
} as const;

export const Flags = { waitLock: 0x01, end: 0x08, termCharSet: 0x80 } as const;
export const Reason = { requestCount: 0x01, termChar: 0x02, end: 0x04 } as const;

export const READ_REQUEST_SIZE = 4096;
/** Used only when a device reports a maxRecvSize of 0. The spec requires at least 1024. */
const FALLBACK_MAX_RECV_SIZE = 1024;

const ERROR_MESSAGES: Record<number, string> = {
  0: 'No error',
  1: 'Syntax error',
  3: 'Device not accessible',
  4: 'Invalid link identifier',
  5: 'Parameter error',
  6: 'Channel not established',
  8: 'Operation not supported',
  9: 'Out of resources',
  11: 'Device locked by another link',
  12: 'No lock held by this link',
  15: 'I/O timeout',
  17: 'I/O error',
  21: 'Invalid address',
  23: 'Abort',
  29: 'Channel already established',
};

export function vxi11ErrorMessage(code: number): string {
  return ERROR_MESSAGES[code] ?? `VXI-11 error ${code}`;
}

/** A device error from the instrument, or a local timeout (code 15). */
export class Vxi11Error extends Error {
  readonly timeout: boolean;
  constructor(readonly code: number, message = vxi11ErrorMessage(code)) {
    super(message);
    this.name = 'Vxi11Error';
    this.timeout = code === 15;
  }
}

// ---- parameter encoders (client to device) ----

export function encodeCreateLinkParms(p: { clientId: number; lockDevice: boolean; lockTimeout: number; device: string }): Uint8Array {
  return concatBytes([encodeI32(p.clientId), encodeBool(p.lockDevice), encodeU32(p.lockTimeout), encodeString(p.device)]);
}

export function encodeDeviceWriteParms(p: { lid: number; ioTimeout: number; lockTimeout: number; flags: number; data: Uint8Array }): Uint8Array {
  return concatBytes([encodeI32(p.lid), encodeU32(p.ioTimeout), encodeU32(p.lockTimeout), encodeI32(p.flags), encodeOpaque(p.data)]);
}

export function encodeDeviceReadParms(p: { lid: number; requestSize: number; ioTimeout: number; lockTimeout: number; flags: number; termChar: number }): Uint8Array {
  return concatBytes([encodeI32(p.lid), encodeU32(p.requestSize), encodeU32(p.ioTimeout), encodeU32(p.lockTimeout), encodeI32(p.flags), encodeI32(p.termChar)]);
}

export function encodeDeviceGenericParms(p: { lid: number; flags: number; lockTimeout: number; ioTimeout: number }): Uint8Array {
  return concatBytes([encodeI32(p.lid), encodeI32(p.flags), encodeU32(p.lockTimeout), encodeU32(p.ioTimeout)]);
}

// ---- result decoders (device to client) ----

export interface CreateLinkResp { error: number; lid: number; abortPort: number; maxRecvSize: number }
export function decodeCreateLinkResp(r: Reader): CreateLinkResp {
  return { error: r.i32(), lid: r.i32(), abortPort: r.u32(), maxRecvSize: r.u32() };
}
export function decodeDeviceWriteResp(r: Reader): { error: number; size: number } {
  return { error: r.i32(), size: r.u32() };
}
export function decodeDeviceReadResp(r: Reader): { error: number; reason: number; data: Uint8Array } {
  return { error: r.i32(), reason: r.i32(), data: r.opaque() };
}
export function decodeDeviceError(r: Reader): number {
  return r.i32();
}

// ---- transport ----

export interface Vxi11Options {
  host: string;
  /** LAN device name, default `inst0`. */
  device?: string;
  timeoutMs: number;
  /** Core channel port. When set, the portmapper is skipped. */
  port?: number;
  /** Portmapper port, default 111. */
  portmapperPort?: number;
  /** Ask create_link for an exclusive lock. Default false. */
  lockDevice?: boolean;
  /** How long a call may wait for another link's lock. Default: no waiting. */
  lockTimeoutMs?: number;
  clientId?: number;
  /** Extra time the client waits beyond io_timeout before it gives up on a reply. Default 1000 ms. */
  rpcGraceMs?: number;
  signal?: AbortSignal;
}

export interface Vxi11Transport extends Transport {
  readonly link: { lid: number; abortPort: number; maxRecvSize: number };
  /** Destroys the connection at once and rejects whatever is in flight. Safe to call twice. */
  abort(): void;
}

/** Timeouts go on the wire as whole milliseconds in an unsigned 32-bit field. */
function wireMs(n: number): number {
  return Math.min(0xffffffff, Math.max(0, Math.round(n)));
}

function check(error: number): void {
  if (error !== 0) throw new Vxi11Error(error);
}

export async function openVxi11(opts: Vxi11Options): Promise<Vxi11Transport> {
  const { host, signal } = opts;
  const timeoutMs = wireMs(opts.timeoutMs);
  const device = opts.device ?? 'inst0';
  const grace = opts.rpcGraceMs ?? 1000;
  const port = opts.port ?? await getPort(host, DEVICE_CORE, DEVICE_CORE_VERSION, { port: opts.portmapperPort, timeoutMs, signal });
  if (!port) throw new Error(`No VXI-11 service on ${host} (the portmapper does not list it)`);

  const rpc = await RpcClient.connect(host, port, { timeoutMs, signal });
  const onAbort = () => rpc.destroy();
  signal?.addEventListener('abort', onAbort, { once: true });

  const call = async (proc: number, args: Uint8Array, ioTimeout: number): Promise<Reader> => {
    try {
      return await rpc.call(DEVICE_CORE, DEVICE_CORE_VERSION, proc, args, ioTimeout + grace);
    } catch (e) {
      if ((e as Error).name === 'TimeoutError') throw new Vxi11Error(15);
      throw e;
    }
  };

  let link: CreateLinkResp;
  try {
    link = decodeCreateLinkResp(await call(Proc.create_link, encodeCreateLinkParms({
      clientId: opts.clientId ?? ((Math.random() * 0x7fffffff) | 0),
      lockDevice: opts.lockDevice ?? false,
      lockTimeout: wireMs(opts.lockTimeoutMs ?? timeoutMs),
      device,
    }), timeoutMs));
    check(link.error);
  } catch (e) {
    signal?.removeEventListener('abort', onAbort);
    rpc.destroy(e as Error);
    throw e;
  }

  const lid = link.lid;
  const maxRecv = link.maxRecvSize > 0 ? link.maxRecvSize : FALLBACK_MAX_RECV_SIZE;
  const lockTimeout = wireMs(opts.lockTimeoutMs ?? 0);
  const lockFlag = lockTimeout > 0 ? Flags.waitLock : 0;
  let closed = false;

  const ensureOpen = () => {
    if (closed) throw new Error('Session closed');
  };

  const transport: Vxi11Transport = {
    link: { lid, abortPort: link.abortPort, maxRecvSize: link.maxRecvSize },

    async write(text: string): Promise<void> {
      ensureOpen();
      const data = Buffer.from(text, 'latin1');
      let off = 0;
      do {
        const n = Math.min(maxRecv, data.length - off);
        const last = off + n >= data.length;
        const resp = decodeDeviceWriteResp(await call(Proc.device_write, encodeDeviceWriteParms({
          lid, ioTimeout: timeoutMs, lockTimeout, flags: (last ? Flags.end : 0) | lockFlag, data: data.subarray(off, off + n),
        }), timeoutMs));
        check(resp.error);
        if (n > 0 && resp.size === 0) throw new Vxi11Error(17);
        off += Math.min(resp.size, n);
      } while (off < data.length);
    },

    async read({ timeoutMs: readTimeout, termination }): Promise<string> {
      ensureOpen();
      const deadline = Date.now() + readTimeout;
      const useTerm = termination.length > 0;
      const termChar = useTerm ? termination.charCodeAt(termination.length - 1) & 0xff : 0;
      const parts: Uint8Array[] = [];
      for (;;) {
        const left = wireMs(deadline - Date.now());
        if (left <= 0) throw new Vxi11Error(15);
        const resp = decodeDeviceReadResp(await call(Proc.device_read, encodeDeviceReadParms({
          lid, requestSize: READ_REQUEST_SIZE, ioTimeout: left, lockTimeout,
          flags: (useTerm ? Flags.termCharSet : 0) | lockFlag, termChar,
        }), left));
        check(resp.error);
        parts.push(resp.data);
        if (resp.reason & (Reason.end | Reason.termChar)) break;
        if (!(resp.reason & Reason.requestCount)) break;
      }
      return Buffer.concat(parts).toString('latin1');
    },

    async clear(): Promise<void> {
      ensureOpen();
      check(decodeDeviceError(await call(Proc.device_clear, encodeDeviceGenericParms({
        lid, flags: lockFlag, lockTimeout, ioTimeout: timeoutMs,
      }), timeoutMs)));
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      signal?.removeEventListener('abort', onAbort);
      if (rpc.closed || rpc.busy) {
        rpc.destroy();
        return;
      }
      try {
        await rpc.call(DEVICE_CORE, DEVICE_CORE_VERSION, Proc.destroy_link, encodeI32(lid), Math.min(timeoutMs, 1000));
      } catch {
        // the link goes away with the connection anyway
      }
      await rpc.close();
    },

    abort(): void {
      closed = true;
      signal?.removeEventListener('abort', onAbort);
      rpc.destroy(abortError());
    },
  };
  return transport;
}

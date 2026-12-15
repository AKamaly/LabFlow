// HiSLIP client (IVI-6.1). Two TCP connections to the same port: the synchronous channel
// carries Data/DataEnd, the asynchronous channel carries device clear and size negotiation.
// Implements the shared Transport contract plus abort() for the session pool.
// Encrypted (TLS) and authenticated sessions from HiSLIP 2.0 are not supported yet.

import type net from 'node:net';
import type { Transport } from '../contracts';
import { abortError, connectTcp } from '../vxi11/rpc';
import {
  HISLIP_PORT, INITIAL_MESSAGE_ID, MessageReader, MessageType as T, PROTOCOL_VERSION, encodeMessage,
  hislipErrorMessage, hislipFatalMessage, nextMessageId, type Message,
} from './message';

/** Vendor id we send in Initialize: two ASCII characters. */
export const CLIENT_VENDOR_ID = 0x4c46; // 'LF'
/** Largest message we accept, announced in AsyncMaximumMessageSize. */
export const CLIENT_MAX_MESSAGE_SIZE = 1 << 20;
const HEADER_SIZE = 16;
const INITIAL_ENCRYPTION_BIT = 0x04;

export class HislipError extends Error {
  constructor(message: string, readonly fatal = false, readonly timeout = false) {
    super(message);
    this.name = 'HislipError';
  }
}

const ioTimeout = () => new HislipError('I/O timeout', false, true);
const text = (m: Message) => Buffer.from(m.payload).toString('latin1');

export interface HislipOptions {
  host: string;
  /** Default 4880. */
  port?: number;
  /** Default `hislip0`. */
  subAddress?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface HislipSessionInfo {
  sessionId: number;
  serverVersion: number;
  overlapped: boolean;
  serverVendor: string;
  maxMessageSize: number;
}

export interface HislipTransport extends Transport {
  readonly session: HislipSessionInfo;
  /** Destroys both connections at once and rejects whatever is in flight. Safe to call twice. */
  abort(): void;
}

interface Waiter { resolve: (m: Message) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

/** One HiSLIP connection: a message queue with a single reader. */
class Channel {
  private queue: Message[] = [];
  private waiter: Waiter | null = null;
  private failed: Error | null = null;

  constructor(readonly sock: net.Socket, label: string, onFatal: (e: Error) => void, ignore: ReadonlySet<number> = new Set()) {
    const reader = new MessageReader();
    sock.on('data', (d) => {
      let msgs: Message[];
      try {
        msgs = reader.push(d);
      } catch (e) {
        onFatal(new HislipError(`Connection to the instrument broke: ${(e as Error).message}`, true));
        return;
      }
      for (const m of msgs) {
        if (m.type === T.FatalError) {
          onFatal(new HislipError(hislipFatalMessage(m.control, text(m)), true));
          return;
        }
        if (ignore.has(m.type)) continue;
        this.deliver(m);
      }
    });
    sock.on('error', (e: NodeJS.ErrnoException) => onFatal(new HislipError(`Connection to ${label} failed (${e.code ?? e.message})`, true)));
    sock.on('close', () => onFatal(new HislipError(`Connection to ${label} closed`, true)));
  }

  get waiting(): boolean {
    return this.waiter !== null;
  }

  private deliver(m: Message): void {
    const w = this.waiter;
    if (w) {
      this.waiter = null;
      clearTimeout(w.timer);
      w.resolve(m);
    } else {
      this.queue.push(m);
    }
  }

  next(timeoutMs: number): Promise<Message> {
    if (this.queue.length) return Promise.resolve(this.queue.shift()!);
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(ioTimeout());
      }, Math.max(0, timeoutMs));
      this.waiter = { resolve, reject, timer };
    });
  }

  drop(): void {
    this.queue = [];
  }

  send(type: number, control: number, param: number, payload?: Uint8Array): Promise<void> {
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      this.sock.write(encodeMessage(type, control, param, payload), (err) => {
        if (err) reject(this.failed ?? err);
        else resolve();
      });
    });
  }

  fail(err: Error): void {
    if (this.failed) return;
    this.failed = err;
    const w = this.waiter;
    this.waiter = null;
    if (w) {
      clearTimeout(w.timer);
      w.reject(err);
    }
    this.sock.destroy();
  }

  end(): Promise<void> {
    const sock = this.sock;
    if (sock.destroyed) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(() => { sock.destroy(); resolve(); }, 200);
      sock.once('close', () => { clearTimeout(t); resolve(); });
      sock.end();
    });
  }
}

async function expectMessage(ch: Channel, type: number, timeoutMs: number, what: string): Promise<Message> {
  const m = await ch.next(timeoutMs);
  if (m.type === type) return m;
  if (m.type === T.Error) throw new HislipError(hislipErrorMessage(m.control, text(m)));
  throw new HislipError(`The instrument sent an unexpected HiSLIP message (type ${m.type}) during ${what}`);
}

export async function openHislip(opts: HislipOptions): Promise<HislipTransport> {
  const { host, timeoutMs, signal } = opts;
  const port = opts.port ?? HISLIP_PORT;
  const subAddress = opts.subAddress ?? 'hislip0';
  const label = `${host}:${port}`;

  let failure: Error | null = null;
  const channels: Channel[] = [];
  const fail = (e: Error) => {
    if (!failure) failure = e;
    for (const c of channels) c.fail(e);
  };
  const onAbort = () => fail(abortError());
  signal?.addEventListener('abort', onAbort, { once: true });

  let info: HislipSessionInfo;
  let sync: Channel;
  let asyncCh: Channel;
  try {
    sync = new Channel(await connectTcp(host, port, timeoutMs, signal), label, fail);
    channels.push(sync);
    await sync.send(T.Initialize, 0, ((PROTOCOL_VERSION << 16) | CLIENT_VENDOR_ID) >>> 0, Buffer.from(subAddress, 'latin1'));
    const init = await expectMessage(sync, T.InitializeResponse, timeoutMs, 'the handshake');
    if (init.control & INITIAL_ENCRYPTION_BIT) {
      throw new HislipError('This instrument requires an encrypted HiSLIP connection, which LabFlow does not support yet', true);
    }
    const sessionId = init.param & 0xffff;

    asyncCh = new Channel(await connectTcp(host, port, timeoutMs, signal), label, fail,
      new Set([T.AsyncServiceRequest, T.AsyncInterrupted]));
    channels.push(asyncCh);
    await asyncCh.send(T.AsyncInitialize, 0, sessionId);
    const ainit = await expectMessage(asyncCh, T.AsyncInitializeResponse, timeoutMs, 'the handshake');

    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(CLIENT_MAX_MESSAGE_SIZE));
    await asyncCh.send(T.AsyncMaximumMessageSize, 0, 0, size);
    const max = await expectMessage(asyncCh, T.AsyncMaximumMessageSizeResponse, timeoutMs, 'the handshake');
    const serverMax = max.payload.length >= 8 ? Buffer.from(max.payload).readBigUInt64BE(0) : BigInt(CLIENT_MAX_MESSAGE_SIZE);

    info = {
      sessionId,
      serverVersion: init.param >>> 16,
      overlapped: (init.control & 0x01) !== 0,
      serverVendor: String.fromCharCode((ainit.param >>> 8) & 0xff, ainit.param & 0xff),
      maxMessageSize: Number(serverMax > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : serverMax),
    };
  } catch (e) {
    signal?.removeEventListener('abort', onAbort);
    const err = failure ?? (e as Error);
    fail(err);
    throw err;
  }

  let closed = false;
  let messageId = INITIAL_MESSAGE_ID;
  let rmtDelivered = false;
  const maxPayload = Math.max(1, info.maxMessageSize - HEADER_SIZE);

  const ensureOpen = () => {
    if (closed) throw new Error('Session closed');
    if (failure) throw failure;
  };

  const abort = () => {
    closed = true;
    signal?.removeEventListener('abort', onAbort);
    fail(abortError());
  };

  return {
    session: info,

    async write(data: string): Promise<void> {
      ensureOpen();
      const bytes = Buffer.from(data, 'latin1');
      let off = 0;
      do {
        const n = Math.min(maxPayload, bytes.length - off);
        const last = off + n >= bytes.length;
        const control = rmtDelivered ? 1 : 0;
        rmtDelivered = false;
        await sync.send(last ? T.DataEnd : T.Data, control, messageId, bytes.subarray(off, off + n));
        messageId = nextMessageId(messageId);
        off += n;
      } while (off < bytes.length);
    },

    async read({ timeoutMs: readTimeout }): Promise<string> {
      ensureOpen();
      const deadline = Date.now() + readTimeout;
      let parts: Uint8Array[] = [];
      for (;;) {
        const m = await sync.next(deadline - Date.now());
        if (m.type === T.Data) {
          parts.push(m.payload);
        } else if (m.type === T.DataEnd) {
          parts.push(m.payload);
          rmtDelivered = true;
          return Buffer.concat(parts).toString('latin1');
        } else if (m.type === T.Error) {
          throw new HislipError(hislipErrorMessage(m.control, text(m)));
        } else if (m.type === T.Interrupted) {
          parts = [];
        }
      }
    },

    async clear(): Promise<void> {
      ensureOpen();
      asyncCh.drop();
      await asyncCh.send(T.AsyncDeviceClear, 0, 0);
      const ack = await expectMessage(asyncCh, T.AsyncDeviceClearAcknowledge, timeoutMs, 'device clear');
      await sync.send(T.DeviceClearComplete, ack.control & 0x01, 0);
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const m = await sync.next(deadline - Date.now());
        if (m.type === T.DeviceClearAcknowledge) {
          info.overlapped = (m.control & 0x01) !== 0;
          break;
        }
        // anything else on the synchronous channel predates the clear and is dropped
      }
      messageId = INITIAL_MESSAGE_ID;
      rmtDelivered = false;
    },

    async close(): Promise<void> {
      if (closed) return;
      if (failure || channels.some((c) => c.waiting)) {
        abort();
        return;
      }
      closed = true;
      signal?.removeEventListener('abort', onAbort);
      await Promise.all(channels.map((c) => c.end()));
    },

    abort,
  };
}

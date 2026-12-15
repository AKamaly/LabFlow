// Lossless, ordered streams over TCP. Items travel as length-prefixed JSON frames (4-byte big-endian length).
// Nothing is dropped: a full reader queue pauses the socket, and TCP flow control makes the writer wait.
import net from 'node:net';
import { decodeValue, encodeValue, isLoopback } from './codec';

export type StreamRole = 'writer' | 'reader';
export interface StreamOptions {
  role: StreamRole;
  /** Listen for the peer (true) or connect to it (false). */
  listen: boolean;
  host?: string;       // default 127.0.0.1
  port: number;        // 0 with listen picks a free port
  buffer?: number;     // reader: items queued before the socket pauses. writer: socket high-water mark in items (x 1 KiB). Default 1024
  token?: string;      // required to listen on a non-loopback host; sent first by the connecting side
  connectTimeoutMs?: number;
}

const MAX_FRAME = 64 * 1024 * 1024;
const abortError = () => new DOMException('Aborted', 'AbortError');

export class StreamEndpoint {
  port = 0;
  private server?: net.Server;
  private sock?: net.Socket;
  private peerWaiters: { ok: () => void; fail: (e: Error) => void }[] = [];
  private queue: unknown[] = [];
  private pending: Buffer = Buffer.alloc(0);
  private ended = false;
  private failure?: Error;
  private waiters: (() => void)[] = [];
  private want = 0;
  private authed: boolean;

  private constructor(readonly opts: Required<Pick<StreamOptions, 'role' | 'listen' | 'port'>> & StreamOptions) {
    this.authed = !(opts.listen && opts.token);
  }

  static async open(opts: StreamOptions): Promise<StreamEndpoint> {
    const host = opts.host ?? '127.0.0.1';
    if (opts.listen && !isLoopback(host) && !opts.token) throw new Error(`Listening on ${host} exposes the stream to the network. Set a token first.`);
    const ep = new StreamEndpoint({ ...opts, host });
    if (opts.listen) await ep.startServer();
    else await ep.connect();
    return ep;
  }

  private get buffer(): number {
    return Math.max(1, this.opts.buffer ?? 1024);
  }

  private startServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      const srv = net.createServer((s) => {
        if (this.sock) return void s.destroy(); // one peer only
        this.attach(s);
      });
      this.server = srv;
      srv.once('error', (e) => reject(new Error(`Cannot listen on ${this.opts.host}:${this.opts.port}: ${e.message}`)));
      srv.listen(this.opts.port, this.opts.host, () => {
        this.port = (srv.address() as net.AddressInfo).port;
        resolve();
      });
    });
  }

  private connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = net.connect({ host: this.opts.host, port: this.opts.port });
      const timer = setTimeout(() => s.destroy(new Error('timed out')), this.opts.connectTimeoutMs ?? 5000);
      s.once('connect', () => {
        clearTimeout(timer);
        s.removeAllListeners('error');
        this.attach(s);
        if (this.opts.token) s.write(this.frame(this.opts.token));
        this.port = this.opts.port;
        resolve();
      });
      s.once('error', (e) => {
        clearTimeout(timer);
        reject(new Error(`Cannot connect the stream to ${this.opts.host}:${this.opts.port}: ${e.message}`));
      });
    });
  }

  private attach(s: net.Socket): void {
    s.setNoDelay(true);
    this.sock = s;
    s.on('error', (e) => this.fail(e));
    s.on('close', () => {
      if (this.sock !== s) return; // a rejected stranger, or already closed by us
      this.ended = true;
      this.wake();
    });
    s.on('data', (d) => {
      if (this.sock === s) this.onData(d);
    });
    s.on('end', () => {
      if (this.sock !== s) return;
      this.ended = true;
      this.wake();
    });
    for (const w of this.peerWaiters.splice(0)) w.ok();
    this.wake();
  }

  private fail(e: Error): void {
    this.failure = e;
    this.ended = true;
    for (const w of this.peerWaiters.splice(0)) w.fail(e);
    this.wake();
  }

  private wake(): void {
    for (const w of this.waiters.splice(0)) w();
  }

  private frame(v: unknown): Buffer {
    const body = Buffer.from(encodeValue(v), 'utf8');
    const out = Buffer.allocUnsafe(4 + body.length);
    out.writeUInt32BE(body.length, 0);
    body.copy(out, 4);
    return out;
  }

  private onData(chunk: Buffer): void {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    if (!this.authed) {
      if (this.pending.length < 4) return;
      const n = this.pending.readUInt32BE(0);
      if (n > 4096) return this.rejectPeer();
      if (this.pending.length < 4 + n) return;
      const given = decodeValue(this.pending.subarray(4, 4 + n).toString('utf8'));
      this.pending = this.pending.subarray(4 + n);
      if (given !== this.opts.token) return this.rejectPeer();
      this.authed = true;
    }
    if (this.opts.role === 'writer') {
      this.pending = Buffer.alloc(0); // a writer ignores anything sent back
      return;
    }
    let off = 0;
    while (this.pending.length - off >= 4) {
      const n = this.pending.readUInt32BE(off);
      if (n > MAX_FRAME) return this.fail(new Error(`Stream frame of ${n} bytes is too large.`));
      if (this.pending.length - off < 4 + n) break;
      this.queue.push(decodeValue(this.pending.subarray(off + 4, off + 4 + n).toString('utf8')));
      off += 4 + n;
    }
    this.pending = off ? this.pending.subarray(off) : this.pending;
    if (this.queue.length >= Math.max(this.buffer, this.want)) this.sock?.pause();
    this.wake();
  }

  private rejectPeer(): void {
    this.sock?.destroy();
    this.sock = undefined;
    this.ended = false;
    this.queue = [];
    this.pending = Buffer.alloc(0);
    this.authed = false;
  }

  /** Resolves when a peer is attached. */
  private async ready(timeoutMs: number, signal?: AbortSignal): Promise<net.Socket> {
    if (this.sock) return this.sock;
    if (this.failure) throw this.failure;
    return new Promise((resolve, reject) => {
      const w = { ok: () => done(), fail: (e: Error) => done(e) };
      const timer = setTimeout(() => done(new Error('No stream peer connected in time.')), timeoutMs);
      const onAbort = () => done(abortError());
      const done = (err?: Error) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        const i = this.peerWaiters.indexOf(w);
        if (i >= 0) this.peerWaiters.splice(i, 1);
        if (err) reject(err);
        else resolve(this.sock!);
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      this.peerWaiters.push(w);
    });
  }

  /** Writes one item. Waits while the socket is backed up, so a fast writer never outruns a slow reader. */
  async write(item: unknown, signal?: AbortSignal, timeoutMs = 10_000): Promise<void> {
    await this.writeMany([item], signal, timeoutMs);
  }

  async writeMany(items: unknown[], signal?: AbortSignal, timeoutMs = 10_000): Promise<void> {
    if (this.opts.role !== 'writer') throw new Error('This stream endpoint is a reader. Use Stream Read.');
    const s = await this.ready(timeoutMs, signal);
    if (this.ended || s.destroyed) throw new Error('The stream peer closed the connection.');
    const buf = Buffer.concat(items.map((i) => this.frame(i)));
    if (s.write(buf)) return;
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => done(abortError());
      const done = (err?: Error) => {
        s.off('drain', onDrain);
        s.off('close', onClose);
        signal?.removeEventListener('abort', onAbort);
        if (err) reject(err);
        else resolve();
      };
      const onDrain = () => done();
      const onClose = () => done(new Error('The stream peer closed the connection.'));
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      s.once('drain', onDrain);
      s.once('close', onClose);
    });
  }

  /** Reads up to `count` items, waiting until that many arrive, the timeout passes, or the writer closes. */
  async read(count: number, timeoutMs: number, signal?: AbortSignal): Promise<{ items: unknown[]; timedOut: boolean; closed: boolean }> {
    if (this.opts.role !== 'reader') throw new Error('This stream endpoint is a writer. Use Stream Write.');
    if (!Number.isInteger(count) || count < 1) throw new Error(`Stream Read count ${count} must be a whole number of at least 1.`);
    const deadline = Date.now() + timeoutMs;
    await this.ready(timeoutMs, signal);
    this.want = count;
    try {
      for (;;) {
        if (this.failure && !this.queue.length) throw this.failure;
        if (this.queue.length >= count || this.ended) break;
        if (this.sock?.isPaused() && this.queue.length < Math.max(this.buffer, count) && !this.ended) this.sock.resume();
        const left = deadline - Date.now();
        if (left <= 0) break;
        await this.wait(left, signal);
      }
      const items = this.queue.splice(0, count);
      if (this.sock?.isPaused() && this.queue.length < this.buffer && !this.ended) this.sock.resume();
      const closed = this.ended && this.queue.length === 0;
      return { items, timedOut: items.length < count && !closed, closed };
    } finally {
      this.want = 0;
    }
  }

  private wait(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const onAbort = () => done(abortError());
      const done = (err?: Error) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        const i = this.waiters.indexOf(fn);
        if (i >= 0) this.waiters.splice(i, 1);
        if (err) reject(err);
        else resolve();
      };
      const fn = () => done();
      const timer = setTimeout(fn, ms);
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(fn);
    });
  }

  /** A writer flushes what it has sent, then closes. A reader drops its queue. */
  async close(): Promise<void> {
    const s = this.sock;
    this.sock = undefined;
    this.queue = [];
    for (const w of this.peerWaiters.splice(0)) w.fail(new Error('The stream was closed.'));
    this.ended = true;
    this.wake();
    if (s && !s.destroyed) {
      if (this.opts.role === 'writer') {
        await new Promise<void>((r) => {
          s.once('close', () => r());
          s.end();
          setTimeout(() => s.destroy(), 2000).unref();
        });
      } else {
        s.destroy();
      }
    }
    const srv = this.server;
    this.server = undefined;
    if (srv) await new Promise<void>((r) => srv.close(() => r()));
  }
}

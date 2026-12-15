// Raw sockets for the TCP and UDP nodes: bytes in, bytes out, no framing. (stream.ts is LabFlow's own framed
// protocol for Stream Open/Read/Write; this file is for talking to devices and services that speak their own.)
import dgram from 'node:dgram';
import net from 'node:net';

const abortError = () => new DOMException('Aborted', 'AbortError');
/** A peer that sends faster than the program reads is paused once this much is waiting. */
const HIGH_WATER = 16 * 1024 * 1024;

export type RawReadMode =
  | { kind: 'bytes'; count: number }               // exactly count bytes
  | { kind: 'line'; terminator: string }           // up to and without the terminator
  | { kind: 'immediate'; max: number };            // whatever has come (at least one byte), up to max

export interface RawReadResult { data: Buffer; timedOut: boolean; closed: boolean }

/** One raw TCP connection, made by connect() or by a listener. */
export class RawTcpConnection {
  private buf: Buffer = Buffer.alloc(0);
  private ended = false;
  private failure?: Error;
  private wake: (() => void) | null = null;
  private paused = false;

  constructor(private readonly sock: net.Socket) {
    sock.setNoDelay(true);
    sock.on('data', (d: Buffer) => {
      this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
      if (this.buf.length > HIGH_WATER && !this.paused) {
        this.paused = true;
        sock.pause();
      }
      this.notify();
    });
    sock.on('end', () => { this.ended = true; this.notify(); });
    sock.on('close', () => { this.ended = true; this.notify(); });
    sock.on('error', (e) => { this.failure ??= e; this.ended = true; this.notify(); });
  }

  /** "host:port" of the other end. */
  get remote(): string {
    return `${this.sock.remoteAddress ?? ''}:${this.sock.remotePort ?? 0}`;
  }

  static connect(host: string, port: number, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<RawTcpConnection> {
    const label = `${host}:${port}`;
    return new Promise((resolve, reject) => {
      if (opts.signal?.aborted) return reject(abortError());
      const sock = net.createConnection({ host, port });
      const done = () => {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => { done(); sock.destroy(); reject(abortError()); };
      const timer = setTimeout(() => { done(); sock.destroy(); reject(new Error(`Could not connect to ${label} within ${opts.timeoutMs} ms.`)); }, opts.timeoutMs);
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      sock.once('error', (e) => { done(); sock.destroy(); reject(new Error(`Could not connect to ${label}: ${e.message}`)); });
      sock.once('connect', () => {
        done();
        sock.removeAllListeners('error');
        resolve(new RawTcpConnection(sock));
      });
    });
  }

  write(data: Buffer): Promise<void> {
    if (this.sock.destroyed || this.sock.writableEnded) return Promise.reject(new Error(`The connection to ${this.remote} is closed.`));
    if (data.length === 0) return Promise.resolve();
    return new Promise((resolve, reject) => this.sock.write(data, (e) => (e ? reject(new Error(`Could not send to ${this.remote}: ${e.message}`)) : resolve())));
  }

  private notify(): void {
    const w = this.wake;
    this.wake = null;
    w?.();
  }

  private take(n: number): Buffer {
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    if (this.paused && this.buf.length < HIGH_WATER / 2) {
      this.paused = false;
      this.sock.resume();
    }
    return Buffer.from(out);
  }

  /** What the mode asks for, if it is here now; null to keep waiting. */
  private ready(mode: RawReadMode): Buffer | null {
    switch (mode.kind) {
      case 'bytes': return this.buf.length >= mode.count ? this.take(mode.count) : null;
      case 'immediate': return this.buf.length > 0 ? this.take(Math.min(this.buf.length, Math.max(1, mode.max))) : null;
      case 'line': {
        const i = this.buf.indexOf(mode.terminator, 0, 'latin1');
        if (i < 0) return null;
        const line = this.take(i);
        this.take(Buffer.byteLength(mode.terminator, 'latin1'));
        return line;
      }
    }
  }

  /**
   * Waits for the data the mode asks for. On timeout nothing is taken (what came stays for the next read) and
   * timedOut is set. When the peer has closed, whatever is left is returned with closed set.
   */
  async read(mode: RawReadMode, timeoutMs: number, signal?: AbortSignal): Promise<RawReadResult> {
    if (mode.kind === 'line' && !mode.terminator) throw new Error('A line read needs a terminator.');
    if (mode.kind === 'bytes' && (!Number.isInteger(mode.count) || mode.count < 0)) throw new Error(`Cannot read ${mode.count} bytes.`);
    if (this.wake) throw new Error('Another read is already waiting on this connection.');
    const deadline = Date.now() + Math.max(0, timeoutMs);
    for (;;) {
      if (signal?.aborted) throw abortError();
      const got = this.ready(mode);
      if (got) return { data: got, timedOut: false, closed: false };
      if (this.ended) {
        if (this.failure && this.buf.length === 0) throw new Error(`The connection to ${this.remote} failed: ${this.failure.message}`);
        return { data: this.take(mode.kind === 'bytes' ? Math.min(mode.count, this.buf.length) : this.buf.length), timedOut: false, closed: true };
      }
      const left = deadline - Date.now();
      if (left <= 0) return { data: Buffer.alloc(0), timedOut: true, closed: false };
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => { this.wake = null; finish(); }, left);
        const onAbort = () => { this.wake = null; finish(); };
        const finish = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.wake = finish;
      });
    }
  }

  close(): Promise<void> {
    if (this.sock.destroyed) return Promise.resolve();
    return new Promise((resolve) => {
      this.sock.once('close', () => resolve());
      this.sock.destroy();
    });
  }
}

/** A TCP listener that hands out one connection per wait(). */
export class RawTcpListener {
  private pending: net.Socket[] = [];
  private wake: (() => void) | null = null;
  private closed = false;

  private constructor(private readonly server: net.Server, readonly port: number, readonly host: string) {
    server.on('connection', (s) => {
      if (this.closed) return void s.destroy();
      s.on('error', () => {});
      this.pending.push(s);
      const w = this.wake;
      this.wake = null;
      w?.();
    });
  }

  /** Listens on host:port. Port 0 picks a free port (see `port`). */
  static listen(host: string, port: number): Promise<RawTcpListener> {
    return new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.once('error', (e) => reject(new Error(`Cannot listen on ${host}:${port}: ${e.message}`)));
      srv.listen(port, host, () => {
        srv.removeAllListeners('error');
        srv.on('error', () => {});
        resolve(new RawTcpListener(srv, (srv.address() as net.AddressInfo).port, host));
      });
    });
  }

  /** The next connection, or null when none came within the timeout. */
  async accept(timeoutMs: number, signal?: AbortSignal): Promise<RawTcpConnection | null> {
    if (this.wake) throw new Error('Another wait is already pending on this listener.');
    const deadline = Date.now() + Math.max(0, timeoutMs);
    for (;;) {
      if (signal?.aborted) throw abortError();
      if (this.closed) throw new Error('The listener is closed.');
      const s = this.pending.shift();
      if (s) {
        s.removeAllListeners('error');
        return new RawTcpConnection(s);
      }
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => { this.wake = null; finish(); }, left);
        const onAbort = () => { this.wake = null; finish(); };
        const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(); };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.wake = finish;
      });
    }
  }

  /** Stops listening. Connections already handed out stay open; ones never waited for are closed. */
  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    for (const s of this.pending.splice(0)) s.destroy();
    const w = this.wake;
    this.wake = null;
    w?.();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

export interface UdpDatagram { data: Buffer; host: string; port: number }

/** A UDP socket bound to a local port: send to any host, receive datagrams in arrival order. */
export class RawUdpSocket {
  private queue: UdpDatagram[] = [];
  private wake: (() => void) | null = null;
  private closed = false;
  private static readonly MAX_QUEUE = 10_000;

  private constructor(private readonly sock: dgram.Socket, readonly port: number) {
    sock.on('message', (msg, rinfo) => {
      // Like any UDP receiver, the oldest datagrams are dropped when the program does not keep up.
      if (this.queue.length >= RawUdpSocket.MAX_QUEUE) this.queue.shift();
      this.queue.push({ data: msg, host: rinfo.address, port: rinfo.port });
      const w = this.wake;
      this.wake = null;
      w?.();
    });
    sock.on('error', () => {});
  }

  /** Binds host:port (port 0 picks a free one). IPv6 when host contains a colon. */
  static open(host: string, port: number, opts: { broadcast?: boolean } = {}): Promise<RawUdpSocket> {
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket({ type: host.includes(':') ? 'udp6' : 'udp4', reuseAddr: false });
      sock.once('error', (e) => { sock.close(); reject(new Error(`Cannot open UDP on ${host}:${port}: ${e.message}`)); });
      sock.bind(port, host || undefined, () => {
        sock.removeAllListeners('error');
        if (opts.broadcast) sock.setBroadcast(true);
        resolve(new RawUdpSocket(sock, sock.address().port));
      });
    });
  }

  send(data: Buffer, host: string, port: number): Promise<void> {
    if (this.closed) return Promise.reject(new Error('The UDP socket is closed.'));
    if (!Number.isInteger(port) || port < 1 || port > 65535) return Promise.reject(new Error(`Port ${port} is out of range (1 to 65535).`));
    return new Promise((resolve, reject) => this.sock.send(data, port, host, (e) => (e ? reject(new Error(`Could not send to ${host}:${port}: ${e.message}`)) : resolve())));
  }

  /** The oldest datagram not read yet, or null when none came within the timeout. */
  async receive(timeoutMs: number, signal?: AbortSignal): Promise<UdpDatagram | null> {
    if (this.wake) throw new Error('Another read is already waiting on this UDP socket.');
    const deadline = Date.now() + Math.max(0, timeoutMs);
    for (;;) {
      if (signal?.aborted) throw abortError();
      const d = this.queue.shift();
      if (d) return d;
      if (this.closed) throw new Error('The UDP socket is closed.');
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => { this.wake = null; finish(); }, left);
        const onAbort = () => { this.wake = null; finish(); };
        const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(); };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.wake = finish;
      });
    }
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    const w = this.wake;
    this.wake = null;
    w?.();
    return new Promise((resolve) => this.sock.close(() => resolve()));
  }
}

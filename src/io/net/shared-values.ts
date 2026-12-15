// Network shared values: a small WebSocket server that keeps the latest value per name, and a client.
// Every value carries a timestamp (set by the server when it arrives) and the host that published it.
// Binds to 127.0.0.1 by default. Listening on any other address requires a token.
import { hostname } from 'node:os';
import { WebSocket, WebSocketServer } from 'ws';
import { decodeValue, encodeValue, isLoopback, tokenEquals } from './codec';

export interface SharedValue { name: string; type: string; value: unknown; timestamp: number; host: string }

export interface SharedServerOptions {
  host?: string;                  // default 127.0.0.1
  port?: number;                  // default 0 (any free port)
  token?: string;                 // required unless the host is loopback
  now?: () => number;
}

type ClientMsg =
  | { t: 'sub'; name: string }
  | { t: 'unsub'; name: string }
  | { t: 'pub'; name: string; type: string; value: string; host?: string };
type ServerMsg =
  | { t: 'value'; name: string; type: string; value: string; timestamp: number; host: string }
  | { t: 'error'; name?: string; message: string };

export class SharedValueServer {
  readonly values = new Map<string, SharedValue>();
  private wss?: WebSocketServer;
  private subs = new Map<WebSocket, Set<string>>();
  private opts: Required<Pick<SharedServerOptions, 'host' | 'port'>> & SharedServerOptions;
  port = 0;
  host = '';

  constructor(opts: SharedServerOptions = {}) {
    this.opts = { host: '127.0.0.1', port: 0, ...opts };
    if (!isLoopback(this.opts.host) && !this.opts.token) {
      throw new Error(`Listening on ${this.opts.host} exposes shared values to the network. Set a token first.`);
    }
  }

  get url(): string {
    const h = this.host === '0.0.0.0' || this.host === '::' ? '127.0.0.1' : this.host;
    return `ws://${h.includes(':') ? `[${h}]` : h}:${this.port}`;
  }

  /** True when the server accepts connections from other machines (the UI shows a banner). */
  get lan(): boolean {
    return !isLoopback(this.opts.host);
  }

  start(): Promise<void> {
    const token = this.opts.token;
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({
        host: this.opts.host,
        port: this.opts.port,
        maxPayload: 8 * 1024 * 1024,
        verifyClient: (info, cb) => {
          if (!token) return cb(true);
          const auth = String(info.req.headers.authorization ?? '');
          const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
          if (tokenEquals(given, token)) cb(true);
          else cb(false, 401, 'Unauthorized');
        },
      });
      this.wss = wss;
      wss.once('error', reject);
      wss.on('listening', () => {
        wss.off('error', reject);
        const a = wss.address();
        if (a && typeof a === 'object') {
          this.port = a.port;
          this.host = a.address;
        }
        resolve();
      });
      wss.on('connection', (ws, req) => this.onConnection(ws, req.socket.remoteAddress ?? 'unknown'));
    });
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  private onConnection(ws: WebSocket, remote: string): void {
    this.subs.set(ws, new Set());
    ws.on('message', (data) => {
      let msg: ClientMsg;
      try {
        msg = JSON.parse(String(data)) as ClientMsg;
      } catch {
        return this.send(ws, { t: 'error', message: 'Message is not valid JSON.' });
      }
      if (!msg || typeof msg.name !== 'string' || !msg.name) return this.send(ws, { t: 'error', message: 'Message has no name.' });
      if (msg.t === 'sub') {
        this.subs.get(ws)!.add(msg.name);
        const cur = this.values.get(msg.name);
        if (cur) this.send(ws, this.valueMsg(cur));
      } else if (msg.t === 'unsub') {
        this.subs.get(ws)!.delete(msg.name);
      } else if (msg.t === 'pub') {
        const cur = this.values.get(msg.name);
        if (cur && cur.type !== msg.type) {
          return this.send(ws, { t: 'error', name: msg.name, message: `Shared value "${msg.name}" is ${cur.type}; it cannot be published as ${msg.type}.` });
        }
        let value: unknown;
        try {
          value = decodeValue(String(msg.value));
        } catch {
          return this.send(ws, { t: 'error', name: msg.name, message: `Value for "${msg.name}" is not valid.` });
        }
        const sv: SharedValue = { name: msg.name, type: String(msg.type), value, timestamp: (this.opts.now ?? Date.now)(), host: msg.host || remote };
        this.values.set(msg.name, sv);
        const out = this.valueMsg(sv);
        for (const [peer, names] of this.subs) if (names.has(msg.name)) this.send(peer, out);
      }
    });
    ws.on('close', () => this.subs.delete(ws));
    ws.on('error', () => this.subs.delete(ws));
  }

  private valueMsg(v: SharedValue): ServerMsg {
    return { t: 'value', name: v.name, type: v.type, value: encodeValue(v.value), timestamp: v.timestamp, host: v.host };
  }

  async close(): Promise<void> {
    const wss = this.wss;
    if (!wss) return;
    this.wss = undefined;
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>((r) => wss.close(() => r()));
  }
}

export interface SharedClientOptions { token?: string; host?: string; connectTimeoutMs?: number }

export class SharedValueClient {
  private ws!: WebSocket;
  private latest = new Map<string, SharedValue>();
  private listeners = new Map<string, Set<(v: SharedValue) => void>>();
  private errors: string[] = [];
  private host: string;

  private constructor(readonly url: string, opts: SharedClientOptions) {
    this.host = opts.host ?? hostname();
  }

  static connect(url: string, opts: SharedClientOptions = {}): Promise<SharedValueClient> {
    const c = new SharedValueClient(url, opts);
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { headers: opts.token ? { Authorization: `Bearer ${opts.token}` } : {}, handshakeTimeout: opts.connectTimeoutMs ?? 5000 });
      c.ws = ws;
      ws.once('open', () => resolve(c));
      ws.once('unexpected-response', (_req, res) => reject(new Error(res.statusCode === 401 ? `Shared value server at ${url} refused the token.` : `Shared value server at ${url} answered ${res.statusCode}.`)));
      ws.once('error', (e) => reject(new Error(`Cannot reach shared value server at ${url}: ${e.message}`)));
      ws.on('message', (data) => c.onMessage(String(data)));
    });
  }

  private onMessage(text: string): void {
    let m: ServerMsg;
    try {
      m = JSON.parse(text) as ServerMsg;
    } catch {
      return;
    }
    if (m.t === 'error') {
      this.errors.push(m.message);
      return;
    }
    if (m.t === 'value') {
      const v: SharedValue = { name: m.name, type: m.type, value: decodeValue(m.value), timestamp: m.timestamp, host: m.host };
      this.latest.set(m.name, v);
      for (const fn of this.listeners.get(m.name) ?? []) fn(v);
    }
  }

  get open(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  /** Errors the server sent back (type conflicts and the like), oldest first. Cleared on read. */
  takeErrors(): string[] {
    return this.errors.splice(0);
  }

  publish(name: string, type: string, value: unknown): void {
    if (!this.open) throw new Error(`Shared value connection to ${this.url} is closed.`);
    this.ws.send(JSON.stringify({ t: 'pub', name, type, value: encodeValue(value), host: this.host } satisfies ClientMsg));
  }

  /** Subscribes to a name. The server replies with the current value at once if there is one. */
  subscribe(name: string, cb: (v: SharedValue) => void = () => {}): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
      this.ws.send(JSON.stringify({ t: 'sub', name } satisfies ClientMsg));
    }
    set.add(cb);
    return () => {
      set!.delete(cb);
      if (set!.size === 0) {
        this.listeners.delete(name);
        if (this.open) this.ws.send(JSON.stringify({ t: 'unsub', name } satisfies ClientMsg));
      }
    };
  }

  get(name: string): SharedValue | undefined {
    return this.latest.get(name);
  }

  /** Waits for a value newer than `afterTs` (or any value when afterTs is undefined). Returns undefined on timeout. */
  waitFor(name: string, opts: { afterTs?: number; timeoutMs: number; signal?: AbortSignal }): Promise<SharedValue | undefined> {
    const ok = (v?: SharedValue): v is SharedValue => !!v && (opts.afterTs === undefined || v.timestamp > opts.afterTs);
    const cur = this.latest.get(name);
    if (ok(cur)) return Promise.resolve(cur);
    return new Promise((resolve, reject) => {
      let off = () => {};
      const done = (v: SharedValue | undefined, err?: Error) => {
        clearTimeout(timer);
        off();
        opts.signal?.removeEventListener('abort', onAbort);
        if (err) reject(err);
        else resolve(v);
      };
      const onAbort = () => done(undefined, new DOMException('Aborted', 'AbortError'));
      const timer = setTimeout(() => done(undefined), opts.timeoutMs);
      if (opts.signal?.aborted) return onAbort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      off = this.subscribe(name, (v) => {
        if (ok(v)) done(v);
      });
    });
  }

  close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((r) => {
      this.ws.once('close', () => r());
      this.ws.terminate();
    });
  }
}

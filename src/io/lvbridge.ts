// The LabVIEW bridge client (LabFlow side). It talks to our own gateway, which runs on a PC where the user
// has their own licensed LabVIEW or LabVIEW Runtime, over TCP with JSON lines. The protocol is specified in
// bridge/labview-gateway/README.md and summarized in docs/interop/BRIDGE.md. Nothing NI-made runs inside LabFlow;
// the VI runs on the user's own LabVIEW on that PC.
//
// LabVIEW is a trademark of National Instruments.
import net from 'node:net';
import { dataTypeSchema } from '../shared/model/schema';
import { typeLabel, type DataType, type ErrorValue, type Waveform } from '../shared/types/datatype';

export const BRIDGE_PROTOCOL = 1;
export const MAX_LINE_BYTES = 16 * 1024 * 1024;
export const DEFAULT_CONNECT_TIMEOUT_MS = 5000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export type BridgeErrorCode =
  | 'bad-address' | 'unreachable' | 'unauthorized' | 'protocol' | 'no-token' | 'closed' | 'timeout' | 'bad-value'
  // codes the gateway sends:
  | 'bad-request' | 'not-found' | 'busy' | 'aborted' | 'unsupported' | 'internal' | (string & {});

export class BridgeError extends Error {
  constructor(readonly code: BridgeErrorCode, message: string, readonly lvCode?: number) {
    super(message);
    this.name = 'BridgeError';
  }
}

export interface BridgeAddress { host: string; port: number }
export interface BridgePort { name: string; type: DataType; required: boolean }
export interface BridgeViInfo { vi: string; inputs: BridgePort[]; outputs: Omit<BridgePort, 'required'>[] }
export interface BridgeListEntry { name: string; kind: 'vi' | 'folder' | 'other' }
export interface BridgeCallResult { outputs: Record<string, unknown>; error: ErrorValue }

/** LVBRIDGE::host::port. Gives null for anything else. */
export function parseBridgeResource(resource: string): BridgeAddress | null {
  const m = /^LVBRIDGE::([^:\s]+)::(\d{1,5})$/i.exec(resource.trim());
  if (!m) return null;
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return null;
  return { host: m[1], port };
}

export function abortError(): Error {
  return new DOMException('The run was aborted.', 'AbortError');
}

// ---- Values ----------------------------------------------------------------------------------------------------

/** A wire type (the gateway sends LabFlow's own type JSON). Anything it cannot read becomes void. */
export function parseWireType(x: unknown): DataType {
  const r = dataTypeSchema.safeParse(x);
  return r.success ? r.data : { k: 'void' };
}

function describe(v: unknown): string {
  if (v === undefined || v === null) return 'nothing';
  if (typeof v === 'string') return 'text';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return 'true/false';
  if (Array.isArray(v)) return 'a list';
  return 'a record';
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const NONFINITE: Record<string, number> = { NaN: NaN, Infinity: Infinity, '-Infinity': -Infinity };

function bad(where: string, what: string, v: unknown): never {
  throw new BridgeError('bad-value', `Bridge value "${where}" should be ${what}, got ${describe(v)}.`);
}

function wireNumber(v: unknown, where: string): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v in NONFINITE) return NONFINITE[v];
  return bad(where, 'a number', v);
}

function intIn(v: unknown, where: string, t: DataType, lo: number, hi: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) bad(where, t.k === 'u32' ? 'an unsigned integer' : 'an integer', v);
  return v as number;
}

/**
 * Converts a value as the gateway sends it into a LabFlow value of type t, checking its shape. where names the
 * terminal (and the path inside it) for the error message.
 */
export function fromWire(v: unknown, t: DataType, where: string): unknown {
  switch (t.k) {
    case 'f64':
      return wireNumber(v, where);
    case 'i32':
      return intIn(v, where, t, -0x80000000, 0x7fffffff);
    case 'u32':
      return intIn(v, where, t, 0, 0xffffffff);
    case 'time':
      if (typeof v !== 'number' || !Number.isFinite(v)) bad(where, 'a time in ms since 1970', v);
      return v;
    case 'bool':
      if (typeof v !== 'boolean') bad(where, typeLabel(t), v);
      return v;
    case 'string':
    case 'path':
    case 'session':
      if (typeof v !== 'string') bad(where, typeLabel(t), v);
      return v;
    case 'enum': {
      const idx = typeof v === 'string' ? t.items.indexOf(v) : v;
      if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= t.items.length) {
        bad(where, `a choice from 0 to ${t.items.length - 1}`, v);
      }
      return idx;
    }
    case 'array':
      if (!Array.isArray(v)) bad(where, typeLabel(t), v);
      return (v as unknown[]).map((x, i) => fromWire(x, t.of, `${where}[${i}]`));
    case 'record': {
      if (!isObj(v)) bad(where, typeLabel(t), v);
      const out: Record<string, unknown> = {};
      for (const f of t.fields) out[f.name] = fromWire((v as Record<string, unknown>)[f.name], f.type, `${where}.${f.name}`);
      return out;
    }
    case 'waveform': {
      if (!isObj(v)) bad(where, 'a waveform', v);
      const w = v as Record<string, unknown>;
      const y = w.y;
      if (!Array.isArray(y)) bad(`${where}.y`, 'a list of numbers', y);
      return {
        t0: fromWire(w.t0, { k: 'time' }, `${where}.t0`) as number,
        dt: wireNumber(w.dt, `${where}.dt`),
        y: (y as unknown[]).map((x, i) => wireNumber(x, `${where}.y[${i}]`)),
      } satisfies Waveform;
    }
    case 'error': {
      if (!isObj(v)) bad(where, 'an error value', v);
      const e = v as Record<string, unknown>;
      if (typeof e.status !== 'boolean') bad(`${where}.status`, 'true/false', e.status);
      return { status: e.status as boolean, code: intIn(e.code, `${where}.code`, { k: 'i32' }, -0x80000000, 0x7fffffff), source: typeof e.source === 'string' ? e.source : bad(`${where}.source`, 'text', e.source) } satisfies ErrorValue;
    }
    case 'void':
      return undefined;
  }
}

const sendNumber = (n: number) => (Number.isFinite(n) ? n : String(n));

/** Converts a LabFlow value of type t into the form the gateway expects. */
export function toWire(v: unknown, t: DataType, where: string): unknown {
  switch (t.k) {
    case 'f64':
      if (typeof v !== 'number') bad(where, 'a number', v);
      return sendNumber(v as number);
    case 'array':
      if (!Array.isArray(v)) bad(where, typeLabel(t), v);
      return (v as unknown[]).map((x, i) => toWire(x, t.of, `${where}[${i}]`));
    case 'record': {
      if (!isObj(v)) bad(where, typeLabel(t), v);
      const out: Record<string, unknown> = {};
      for (const f of t.fields) out[f.name] = toWire((v as Record<string, unknown>)[f.name], f.type, `${where}.${f.name}`);
      return out;
    }
    case 'waveform': {
      const w = fromWire(v, t, where) as Waveform;
      return { t0: w.t0, dt: sendNumber(w.dt), y: w.y.map(sendNumber) };
    }
    case 'void':
      return null;
    default:
      return fromWire(v, t, where);
  }
}

// ---- Client ----------------------------------------------------------------------------------------------------

export type BridgeSocketFactory = (host: string, port: number, timeoutMs: number, signal?: AbortSignal) => Promise<net.Socket>;

export const connectBridgeSocket: BridgeSocketFactory = (host, port, timeoutMs, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const s = net.connect({ host, port });
    s.setNoDelay(true);
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => { s.destroy(); reject(abortError()); });
    const timer = setTimeout(() => finish(() => {
      s.destroy();
      reject(new BridgeError('unreachable', `Could not reach the LabVIEW bridge at ${host}:${port}: no answer within ${timeoutMs} ms. Check that the gateway is running on that PC and that its port is open.`));
    }), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    s.once('connect', () => finish(() => resolve(s)));
    s.once('error', (e) => finish(() => reject(new BridgeError('unreachable', `Could not reach the LabVIEW bridge at ${host}:${port}: ${e.message}. Check that the gateway is running on that PC and that its port is open.`))));
  });

interface Pending { resolve(result: unknown): void; reject(e: Error): void }
export interface RequestOpts { signal?: AbortSignal; timeoutMs?: number }

export class LvBridgeClient {
  private pending = new Map<string, Pending>();
  private seq = 0;
  private buf = '';
  private isClosed = false;

  private constructor(readonly host: string, readonly port: number, private readonly sock: net.Socket) {
    sock.setEncoding('utf8');
    sock.on('data', (d: string) => this.onData(d));
    sock.on('error', () => {});
    sock.on('close', () => this.shut('The connection to the LabVIEW bridge closed.'));
  }

  get closed(): boolean {
    return this.isClosed;
  }

  /** Connects and says hello with the token. Rejects with a plain message if the token or protocol is refused. */
  static async connect(resource: string, token: string, opts: { signal?: AbortSignal; timeoutMs?: number; socket?: BridgeSocketFactory } = {}): Promise<LvBridgeClient> {
    const addr = parseBridgeResource(resource);
    if (!addr) throw new BridgeError('bad-address', `"${resource}" is not a bridge address. Use LVBRIDGE::host::port.`);
    const timeoutMs = opts.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    const sock = await (opts.socket ?? connectBridgeSocket)(addr.host, addr.port, timeoutMs, opts.signal);
    const c = new LvBridgeClient(addr.host, addr.port, sock);
    const where = `${addr.host}:${addr.port}`;
    try {
      const r = (await c.request('hello', { protocol: BRIDGE_PROTOCOL, client: 'LabFlow', token }, { signal: opts.signal, timeoutMs })) as { protocol?: unknown };
      if (r?.protocol !== BRIDGE_PROTOCOL) {
        throw new BridgeError('protocol', `The LabVIEW bridge at ${where} speaks protocol ${String(r?.protocol)}, and LabFlow speaks ${BRIDGE_PROTOCOL}. Update one of them so they match.`);
      }
    } catch (e) {
      c.close();
      if (e instanceof BridgeError && (e.code === 'unauthorized' || (e.code === 'closed' && !opts.signal?.aborted))) {
        throw new BridgeError('unauthorized', `The LabVIEW bridge at ${where} refused the token. Copy the token shown by the bridge on that PC and paste it into LabFlow again.`);
      }
      throw e;
    }
    return c;
  }

  /** Runs a VI on the bridge PC. A VI's own error out comes back as result.error; a gateway failure rejects. */
  call(vi: string, inputs: Record<string, unknown>, opts: RequestOpts = {}): Promise<BridgeCallResult> {
    return this.request('call', { vi, inputs }, { ...opts, timeoutMs: opts.timeoutMs ?? 0, cancellable: true, what: `The bridge call to ${vi}` }) as Promise<BridgeCallResult>;
  }

  async list(folder: string, opts: RequestOpts = {}): Promise<BridgeListEntry[]> {
    const r = (await this.request('list', { folder }, opts)) as { entries?: unknown };
    if (!Array.isArray(r?.entries)) throw new BridgeError('bad-request', 'The LabVIEW bridge sent a list without entries.');
    return r.entries.map((e) => ({
      name: String((e as BridgeListEntry).name),
      kind: ['vi', 'folder'].includes((e as BridgeListEntry).kind) ? (e as BridgeListEntry).kind : 'other',
    }));
  }

  /** The VI's connector: its input and output terminals with LabFlow types. */
  async info(vi: string, opts: RequestOpts = {}): Promise<BridgeViInfo> {
    const r = (await this.request('info', { vi }, opts)) as { inputs?: unknown[]; outputs?: unknown[] };
    const ports = (list: unknown) => (Array.isArray(list) ? list : []).map((p) => p as { name?: unknown; type?: unknown; required?: unknown });
    return {
      vi,
      inputs: ports(r?.inputs).map((p) => ({ name: String(p.name), type: parseWireType(p.type), required: p.required === true })),
      outputs: ports(r?.outputs).map((p) => ({ name: String(p.name), type: parseWireType(p.type) })),
    };
  }

  /** Asks the gateway to abort a running call. The call itself then rejects with code 'aborted'. */
  async abort(callId: string, opts: RequestOpts = {}): Promise<void> {
    await this.request('abort', { callId }, opts);
  }

  close(): void {
    this.sock.destroy();
    this.shut('The connection to the LabVIEW bridge closed.');
  }

  private shut(message: string): void {
    this.isClosed = true;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) p.reject(new BridgeError('closed', message));
  }

  private request(op: string, fields: Record<string, unknown>, opts: RequestOpts & { cancellable?: boolean; what?: string }): Promise<unknown> {
    if (this.isClosed) return Promise.reject(new BridgeError('closed', 'The connection to the LabVIEW bridge is closed.'));
    if (opts.signal?.aborted) return Promise.reject(abortError());
    const id = `r${++this.seq}`;
    const timeoutMs = opts.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = () => {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
        this.pending.delete(id);
      };
      const cancelRemote = () => {
        if (opts.cancellable && !this.isClosed) this.request('abort', { callId: id }, { timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS }).catch(() => {});
      };
      const onAbort = () => {
        finish();
        cancelRemote();
        reject(abortError());
      };
      this.pending.set(id, {
        resolve: (r) => { finish(); resolve(r); },
        reject: (e) => { finish(); reject(e); },
      });
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          finish();
          cancelRemote();
          const what = opts.what ?? `The LabVIEW bridge (${op})`;
          reject(new BridgeError('timeout', `${what} did not finish within ${timeoutMs} ms.${opts.cancellable ? ' LabFlow asked the bridge to abort it.' : ''}`));
        }, timeoutMs);
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      this.sock.write(`${JSON.stringify({ id, op, ...fields })}\n`);
    });
  }

  private onData(d: string): void {
    this.buf += d;
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (line) this.onLine(line);
    }
    if (Buffer.byteLength(this.buf) > MAX_LINE_BYTES) {
      this.sock.destroy();
      this.shut('The LabVIEW bridge sent a line longer than 16 MB, so LabFlow closed the connection.');
    }
  }

  private onLine(line: string): void {
    let m: { id?: unknown; ok?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown; lvCode?: unknown } };
    try {
      m = JSON.parse(line);
    } catch {
      this.sock.destroy();
      this.shut('The LabVIEW bridge sent a line that is not JSON, so LabFlow closed the connection.');
      return;
    }
    const p = typeof m?.id === 'string' ? this.pending.get(m.id) : undefined;
    if (!p) return; // late answer to an aborted request, or an event this client does not use
    if (m.ok === true) {
      p.resolve(m.result);
      return;
    }
    const code = typeof m.error?.code === 'string' ? m.error.code : 'internal';
    const message = typeof m.error?.message === 'string' ? m.error.message : 'The LabVIEW bridge reported a failure.';
    const lvCode = typeof m.error?.lvCode === 'number' ? m.error.lvCode : undefined;
    p.reject(new BridgeError(code, `LabVIEW bridge: ${message}`, lvCode));
  }
}

// ---- Connections for runs ----------------------------------------------------------------------------------------

/** Gives the token the user pasted for this bridge (main keeps it in the Keychain). */
export type BridgeTokenProvider = (resource: string) => Promise<string | undefined> | string | undefined;

let tokenProvider: BridgeTokenProvider = () => undefined;
const pool = new Map<string, Promise<LvBridgeClient>>();

export function setBridgeTokenProvider(p: BridgeTokenProvider): void {
  tokenProvider = p;
}

/** One shared connection per bridge address, opened on first use and reopened if it closed. */
export async function getBridge(resource: string, signal?: AbortSignal): Promise<LvBridgeClient> {
  const addr = parseBridgeResource(resource);
  if (!addr) throw new BridgeError('bad-address', `"${resource}" is not a bridge address. Use LVBRIDGE::host::port.`);
  const key = `${addr.host.toLowerCase()}:${addr.port}`;
  const existing = pool.get(key);
  if (existing) {
    const c = await existing.catch(() => undefined);
    if (c && !c.closed) return c;
    if (pool.get(key) === existing) pool.delete(key);
  }
  const p = (async () => {
    const token = await tokenProvider(resource);
    if (!token) {
      throw new BridgeError('no-token', `No bridge token is saved for ${addr.host}:${addr.port}. Paste the token shown by the bridge on that PC into LabFlow's bridge settings.`);
    }
    return LvBridgeClient.connect(resource, token, { signal });
  })();
  pool.set(key, p);
  p.catch(() => {
    if (pool.get(key) === p) pool.delete(key);
  });
  return p;
}

/** Closes every bridge connection (call at the end of a run or on quit). */
export async function closeAllBridges(): Promise<void> {
  const all = [...pool.values()];
  pool.clear();
  await Promise.all(all.map((p) => p.then((c) => c.close(), () => undefined)));
}

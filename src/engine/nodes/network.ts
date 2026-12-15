// Network nodes: shared values over WebSocket, lossless streams over TCP, and HTTP clients.
import { z } from 'zod';
import { closeStream, getStream, openStream, sharedClient } from '../../io/net/hub';
import { httpRequest } from '../../io/net/http-client';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';

const VALUE_TYPES = ['f64', 'i32', 'u32', 'bool', 'string', 'list.f64', 'list.string', 'list.bool'] as const;
type ValueType = (typeof VALUE_TYPES)[number];
const typeOf = (t: ValueType): DataType => (t.startsWith('list.') ? { k: 'array', of: { k: t.slice(5) as 'f64' } } : { k: t as 'f64' });
const dflt = (t: ValueType): unknown => (t.startsWith('list.') ? [] : t === 'bool' ? false : t === 'string' ? '' : 0);

function check(t: ValueType, v: unknown, what: string): void {
  const bad = (): never => {
    throw new Error(`${what} expects ${t}, got ${Array.isArray(v) ? 'a list' : typeof v}.`);
  };
  const scalar = (k: string, x: unknown) => {
    if (k === 'bool' ? typeof x !== 'boolean' : k === 'string' ? typeof x !== 'string' : typeof x !== 'number') bad();
  };
  if (t.startsWith('list.')) {
    if (!Array.isArray(v)) bad();
    for (const x of v as unknown[]) scalar(t.slice(5), x);
  } else scalar(t, v);
}

const SESSION = { k: 'session' } as const;
const valueType = z.enum(VALUE_TYPES);

// ---- shared values -------------------------------------------------------

const sharedCfg = z.object({
  name: z.string().min(1, 'Name the shared value.'),
  type: valueType.default('f64'),
  url: z.string().default(''),
  token: z.string().optional(),
});
type SharedCfg = z.infer<typeof sharedCfg>;
const subCfg = sharedCfg.extend({ timeoutMs: z.number().int().min(0).max(3_600_000).default(1000), waitForNew: z.boolean().default(false) });
type SubCfg = z.infer<typeof subCfg>;

const publish: NodeDef<SharedCfg> = {
  kind: 'net.publish', title: 'Publish Shared Value', category: 'Program', aliases: ['publish', 'shared variable', 'network publish', 'websocket send'], glyph: 'NP',
  inputs: (c) => [{ id: 'value', label: 'value', type: typeOf(c.type) }],
  outputs: [],
  config: sharedCfg, effects: 'io',
  doc: 'Sends a value to a shared value server under a name. Every subscriber to that name receives it with a timestamp and the name of this computer. A name keeps one type: publishing a different type under the same name is refused. Leave the URL empty to use the server started from the Tools menu; any other address needs the server\'s token.',
  evaluate: async (i, ctx, cfg) => {
    check(cfg.type, i.value, `Shared value "${cfg.name}"`);
    const c = await sharedClient(cfg.url, cfg.token, ctx.runId);
    c.publish(cfg.name, cfg.type, i.value);
    return {};
  },
};

const subscribe: NodeDef<SubCfg> = {
  kind: 'net.subscribe', title: 'Subscribe Shared Value', category: 'Program', aliases: ['subscribe', 'shared variable', 'network subscribe', 'websocket receive'], glyph: 'NS',
  inputs: [],
  outputs: (c) => [
    { id: 'value', label: 'value', type: typeOf(c.type) },
    { id: 'timestamp', label: 'timestamp', type: { k: 'f64' } },
    { id: 'host', label: 'host', type: { k: 'string' } },
    { id: 'timedOut', label: 'timed out', type: { k: 'bool' } },
  ],
  config: subCfg, effects: 'io',
  doc: 'Reads the latest value published under a name, with its timestamp (milliseconds since 1970) and the host that sent it. It waits up to the timeout for a first value. With "wait for new" on, it waits for a value newer than the last one this node returned. On timeout it returns the type\'s default and sets timed out.',
  evaluate: async (_i, ctx, cfg) => {
    const c = await sharedClient(cfg.url, cfg.token, ctx.runId);
    const key = `${cfg.url}|${cfg.name}`;
    const after = cfg.waitForNew ? lastSeen.get(`${ctx.runId}|${key}`) : undefined;
    const v = await c.waitFor(cfg.name, { afterTs: after, timeoutMs: cfg.timeoutMs, signal: ctx.signal });
    if (!v) return { value: dflt(cfg.type), timestamp: 0, host: '', timedOut: true };
    if (v.type !== cfg.type) throw new Error(`Shared value "${cfg.name}" is ${v.type}, but this node reads ${cfg.type}.`);
    lastSeen.set(`${ctx.runId}|${key}`, v.timestamp);
    return { value: v.value, timestamp: v.timestamp, host: v.host, timedOut: false };
  },
};
const lastSeen = new Map<string, number>();

// ---- streams -------------------------------------------------------------

const streamOpenCfg = z.object({
  role: z.enum(['writer', 'reader']).default('writer'),
  listen: z.boolean().default(false),
  host: z.string().default('127.0.0.1'),
  port: z.number().int().min(0).max(65535).default(0),
  buffer: z.number().int().min(1).max(10_000_000).default(1024),
  token: z.string().optional(),
});
const streamValueCfg = z.object({ type: valueType.default('f64') });
const streamReadCfg = streamValueCfg;

const streamOpen: NodeDef<z.infer<typeof streamOpenCfg>> = {
  kind: 'stream.open', title: 'Stream Open', category: 'Program', aliases: ['open stream', 'tcp stream', 'queue over network', 'network stream'], glyph: 'SO',
  inputs: [],
  outputs: [{ id: 'stream', label: 'stream', type: SESSION }, { id: 'port', label: 'port', type: { k: 'u32' } }],
  config: streamOpenCfg, effects: 'io',
  doc: 'Opens one end of a lossless, ordered stream over TCP. One end listens and the other connects; either can be the writer. Buffer is how many items a reader holds before it makes the writer wait, so nothing is dropped. With listen on and port 0 the system picks a free port and the port output says which. Listening on any address but this computer needs a token.',
  evaluate: async (_i, ctx, cfg) => {
    const { id, port } = await openStream({ role: cfg.role, listen: cfg.listen, host: cfg.host, port: cfg.port, buffer: cfg.buffer, token: cfg.token },
      ctx.runId);
    return { stream: id, port };
  },
};

const streamWrite: NodeDef<z.infer<typeof streamValueCfg>> = {
  kind: 'stream.write', title: 'Stream Write', category: 'Program', aliases: ['write stream', 'send stream', 'enqueue network'], glyph: 'SW',
  inputs: (c) => [{ id: 'stream', label: 'stream', type: SESSION }, { id: 'value', label: 'value', type: typeOf(c.type) }],
  outputs: [{ id: 'stream', label: 'stream', type: SESSION }],
  config: streamValueCfg, effects: 'io',
  doc: 'Sends one item down a stream. If the reader is slow, this node waits until there is room, so items are never lost and arrive in the order they were written.',
  evaluate: async (i, ctx, cfg) => {
    check(cfg.type, i.value, 'Stream Write');
    await getStream(String(i.stream)).write(i.value, ctx.signal);
    return { stream: i.stream };
  },
};

const streamRead: NodeDef<z.infer<typeof streamReadCfg>> = {
  kind: 'stream.read', title: 'Stream Read', category: 'Program', aliases: ['read stream', 'receive stream', 'dequeue network'], glyph: 'SR',
  inputs: [
    { id: 'stream', label: 'stream', type: SESSION },
    { id: 'count', label: 'count', type: { k: 'u32' }, optional: true, default: 1 },
    { id: 'timeoutMs', label: 'timeout (ms)', type: { k: 'u32' }, optional: true, default: 1000 },
  ],
  outputs: (c) => [
    { id: 'items', label: 'items', type: { k: 'array', of: typeOf(c.type) } },
    { id: 'timedOut', label: 'timed out', type: { k: 'bool' } },
    { id: 'closed', label: 'closed', type: { k: 'bool' } },
    { id: 'stream', label: 'stream', type: SESSION },
  ] as PortDef[],
  config: streamReadCfg, effects: 'io',
  doc: 'Takes up to count items from a stream, oldest first. It waits until that many have arrived or the timeout passes. Timed out is true when fewer arrived. Closed is true when the writer has closed and everything has been read.',
  evaluate: async (i, ctx) => {
    const r = await getStream(String(i.stream)).read(Number(i.count ?? 1), Number(i.timeoutMs ?? 1000), ctx.signal);
    return { items: r.items, timedOut: r.timedOut, closed: r.closed, stream: i.stream };
  },
};

const streamClose: NodeDef = {
  kind: 'stream.close', title: 'Stream Close', category: 'Program', aliases: ['close stream', 'disconnect stream'], glyph: 'SX',
  inputs: [{ id: 'stream', label: 'stream', type: SESSION }], outputs: [], effects: 'io',
  doc: 'Closes a stream. A writer sends what it still holds before it closes, so the reader gets every item. Closing a stream that is already closed does nothing.',
  evaluate: async (i) => {
    await closeStream(String(i.stream));
    return {};
  },
};

// ---- HTTP client ---------------------------------------------------------

const httpCfg = z.object({ timeoutMs: z.number().int().min(1).max(600_000).default(10_000) });
type HttpCfg = z.infer<typeof httpCfg>;

function httpNode(method: 'GET' | 'POST' | 'PUT' | 'DELETE', aliases: string[]): NodeDef<HttpCfg> {
  const hasBody = method === 'POST' || method === 'PUT';
  const lower = method.toLowerCase();
  return {
    kind: `http.${lower}`, title: `HTTP ${method[0]}${lower.slice(1)}`, category: 'Program', aliases: ['http', 'web request', 'rest', ...aliases], glyph: method === 'GET' ? 'GET' : method === 'DELETE' ? 'DEL' : method,
    inputs: [
      { id: 'url', label: 'url', type: { k: 'string' } },
      ...(hasBody ? [{ id: 'body', label: 'body', type: { k: 'string' }, optional: true, default: '' } as PortDef] : []),
      { id: 'headers', label: 'headers', type: { k: 'array', of: { k: 'string' } }, optional: true, default: [] },
    ],
    outputs: [
      { id: 'status', label: 'status', type: { k: 'u32' } },
      { id: 'ok', label: 'ok', type: { k: 'bool' } },
      { id: 'body', label: 'body', type: { k: 'string' } },
      { id: 'headers', label: 'headers', type: { k: 'array', of: { k: 'string' } } },
    ],
    config: httpCfg, effects: 'io',
    doc: `Sends an HTTP ${method} request and returns the status code, the reply body as text, and the reply headers as "Name: value" lines. Headers go in as a list of "Name: value" lines. Ok is true for a 2xx status; an error status such as 404 is a result, not a failure. A refused connection or no answer within the timeout is an error.`,
    evaluate: async (i, ctx, cfg) => {
      const r = await httpRequest({ method, url: String(i.url), headers: (i.headers as string[] | undefined) ?? [], body: hasBody ? String(i.body ?? '') : undefined, timeoutMs: cfg.timeoutMs, signal: ctx.signal });
      return { status: r.status, ok: r.ok, body: r.body, headers: r.headers };
    },
  };
}

export function registerNetwork(reg: NodeRegistry): void {
  for (const d of [
    publish, subscribe, streamOpen, streamWrite, streamRead, streamClose,
    httpNode('GET', ['http get', 'fetch', 'download']),
    httpNode('POST', ['http post', 'send']),
    httpNode('PUT', ['http put', 'update']),
    httpNode('DELETE', ['http delete', 'remove']),
  ]) reg.register(d);
}

// Process-wide registry for the network nodes: the optional local shared-value server, cached shared-value
// clients, and open streams. Nothing here listens until the user starts it.
import { SharedValueClient, SharedValueServer, type SharedServerOptions } from './shared-values';
import { StreamEndpoint, type StreamOptions } from './stream';

let local: SharedValueServer | undefined;
// Clients and streams remember the run that opened them, so a run ending closes only its own (I4).
const clients = new Map<string, { p: Promise<SharedValueClient>; runId?: string }>();
const streams = new Map<string, { ep: StreamEndpoint; runId?: string }>();
let counter = 0;

/** Tools > Start Shared Values. Returns the server so the UI can show its URL and any banner. */
export async function startLocalSharedServer(opts: SharedServerOptions = {}): Promise<SharedValueServer> {
  if (local) throw new Error(`The shared value server is already running at ${local.url}.`);
  const s = new SharedValueServer(opts);
  await s.start();
  local = s;
  return s;
}

export async function stopLocalSharedServer(): Promise<void> {
  const s = local;
  local = undefined;
  await s?.close();
}

export const localSharedUrl = (): string | undefined => local?.url;

/** One connection per run, url and token, shared by every node in that run. */
export function sharedClient(url: string, token?: string, runId?: string): Promise<SharedValueClient> {
  const target = url || localSharedUrl();
  if (!target) throw new Error('Set the server URL on this node, or start the shared value server first.');
  const key = `${runId ?? ''}|${target}|${token ?? ''}`;
  let c = clients.get(key);
  if (!c) {
    const p = SharedValueClient.connect(target, { token });
    p.catch(() => clients.delete(key));
    c = { p, runId };
    clients.set(key, c);
  }
  return c.p;
}

/** Opens a stream end. `runId` is the run that owns it (closed when that run ends). */
export async function openStream(opts: StreamOptions, runId?: string): Promise<{ id: string; port: number }> {
  const ep = await StreamEndpoint.open(opts);
  const id = `stream-${++counter}`;
  streams.set(id, { ep, runId });
  return { id, port: ep.port };
}

export function getStream(id: string): StreamEndpoint {
  const s = streams.get(id);
  if (!s) throw new Error(`Stream "${id}" is not open. Wire the stream from Stream Open.`);
  return s.ep;
}

export async function closeStream(id: string): Promise<void> {
  const s = streams.get(id);
  if (!s) return;
  streams.delete(id);
  await s.ep.close();
}

export const openStreamCount = (): number => streams.size;

async function closeClients(keys: string[]): Promise<void> {
  const cs = keys.map((k) => clients.get(k)!).filter(Boolean);
  for (const k of keys) clients.delete(k);
  await Promise.all(cs.map((c) => c.p.then((x) => x.close(), () => {})));
}

/** Closes every stream and client connection (app shutdown, or a cleanup with no run id). The local server keeps running. */
export async function closeAllNet(): Promise<void> {
  await Promise.all([...streams.keys()].map(closeStream));
  await closeClients([...clients.keys()]);
}

/** Called when a run ends: closes that run's streams and client connections, and leaves other runs' open. */
export async function closeRunNet(runId: string): Promise<void> {
  await Promise.all([...streams].filter(([, s]) => s.runId === runId).map(([id]) => closeStream(id)));
  await closeClients([...clients].filter(([, c]) => c.runId === runId).map(([k]) => k));
}

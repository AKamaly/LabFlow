import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { SharedValueClient, SharedValueServer } from './shared-values';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});
async function server(opts = {}) {
  const s = new SharedValueServer(opts);
  await s.start();
  cleanup.push(() => s.close());
  return s;
}
async function client(url: string, opts = {}) {
  const c = await SharedValueClient.connect(url, opts);
  cleanup.push(() => c.close());
  return c;
}

describe('shared values', () => {
  it('binds to 127.0.0.1 by default', async () => {
    const s = await server();
    expect(s.host).toBe('127.0.0.1');
    expect(s.lan).toBe(false);
  });

  it('publishes from one engine instance and subscribes from another, with timestamp and source host', async () => {
    const s = await server({ now: () => 1234 });
    const pub = await client(s.url, { host: 'bench-a' });
    const sub = await client(s.url, { host: 'bench-b' });
    const got = sub.waitFor('vout', { timeoutMs: 2000 });
    sub.subscribe('vout');
    pub.publish('vout', 'f64', 3.3);
    const v = await got;
    expect(v).toMatchObject({ name: 'vout', value: 3.3, timestamp: 1234, host: 'bench-a', type: 'f64' });
  });

  it('a late subscriber gets the current value at once', async () => {
    const s = await server();
    const pub = await client(s.url);
    pub.publish('late', 'string', 'hello');
    await new Promise((r) => setTimeout(r, 50));
    const sub = await client(s.url);
    const v = await sub.waitFor('late', { timeoutMs: 2000 });
    expect(v?.value).toBe('hello');
  });

  it('waitFor with afterTs ignores old values and times out with undefined', async () => {
    let t = 10;
    const s = await server({ now: () => t });
    const pub = await client(s.url);
    const sub = await client(s.url);
    pub.publish('x', 'f64', 1);
    expect((await sub.waitFor('x', { timeoutMs: 2000 }))?.timestamp).toBe(10);
    expect(await sub.waitFor('x', { afterTs: 10, timeoutMs: 80 })).toBeUndefined();
    t = 20;
    const next = sub.waitFor('x', { afterTs: 10, timeoutMs: 2000 });
    pub.publish('x', 'f64', 2);
    expect((await next)?.value).toBe(2);
  });

  it('carries NaN and Infinity and lists', async () => {
    const s = await server();
    const pub = await client(s.url);
    const sub = await client(s.url);
    const got = sub.waitFor('w', { timeoutMs: 2000 });
    pub.publish('w', 'list.f64', [1, NaN, Infinity, -Infinity]);
    expect((await got)?.value).toEqual([1, NaN, Infinity, -Infinity]);
  });

  it('refuses a type change under the same name', async () => {
    const s = await server();
    const pub = await client(s.url);
    pub.publish('t', 'f64', 1);
    pub.publish('t', 'string', 'x');
    await new Promise((r) => setTimeout(r, 100));
    expect(pub.takeErrors()[0]).toMatch(/is f64; it cannot be published as string/);
    expect(s.values.get('t')?.value).toBe(1);
  });

  it('stops delivering after unsubscribe', async () => {
    const s = await server();
    const pub = await client(s.url);
    const sub = await client(s.url);
    const seen: unknown[] = [];
    const off = sub.subscribe('u', (v) => seen.push(v.value));
    pub.publish('u', 'f64', 1);
    await new Promise((r) => setTimeout(r, 80));
    off();
    pub.publish('u', 'f64', 2);
    await new Promise((r) => setTimeout(r, 80));
    expect(seen).toEqual([1]);
  });

  it('a token is required: wrong or missing is refused, right is accepted', async () => {
    const s = await server({ token: 'sekret' });
    await expect(SharedValueClient.connect(s.url)).rejects.toThrow(/refused the token/);
    await expect(SharedValueClient.connect(s.url, { token: 'nope' })).rejects.toThrow(/refused the token/);
    const c = await client(s.url, { token: 'sekret' });
    expect(c.open).toBe(true);
  });

  it('refuses to listen off-loopback without a token, and flags LAN with one', async () => {
    expect(() => new SharedValueServer({ host: '0.0.0.0' })).toThrow(/Set a token/);
    const s = await server({ host: '0.0.0.0', token: 't' });
    expect(s.lan).toBe(true);
    expect(s.url).toBe(`ws://127.0.0.1:${s.port}`);
  });

  it('abort ends a wait', async () => {
    const s = await server();
    const sub = await client(s.url);
    const ac = new AbortController();
    const p = sub.waitFor('never', { timeoutMs: 5000, signal: ac.signal });
    setTimeout(() => ac.abort(), 20);
    await expect(p).rejects.toThrow(/Aborted/);
  });

  it('survives a malformed message', async () => {
    const s = await server();
    const ws = new WebSocket(s.url);
    await new Promise((r) => ws.once('open', r));
    ws.send('not json');
    await new Promise((r) => setTimeout(r, 50));
    const c = await client(s.url);
    expect(c.open).toBe(true);
    ws.terminate();
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { createServiceRouter, startWebService, validateServices, type ServiceDecl, type WebServiceHandle } from './service';

const services: ServiceDecl[] = [
  { method: 'POST', path: '/add', program: 'add.lfp' },
  { method: 'GET', path: '/echo', program: 'echo.lfp' },
  { method: 'GET', path: '/items/:id', program: 'item.lfp' },
];
const calls: { program: string; inputs: Record<string, unknown> }[] = [];
const fake = async (program: string, inputs: Record<string, unknown>) => {
  calls.push({ program, inputs });
  if (program === 'add.lfp') return { sum: Number(inputs.a) + Number(inputs.b) };
  if (program === 'boom.lfp') throw new Error('Divide by zero in node n3');
  return { ...inputs };
};

describe('createServiceRouter', () => {
  it('maps a JSON body to inputs and returns the outputs', async () => {
    const r = createServiceRouter(services, fake);
    const out = await r({ method: 'POST', path: '/add', body: { a: 2, b: 3 } });
    expect(out).toEqual({ status: 200, body: { sum: 5 } });
    expect(calls.at(-1)).toEqual({ program: 'add.lfp', inputs: { a: 2, b: 3 } });
  });
  it('maps query and path parameters; the body wins on a clash', async () => {
    const r = createServiceRouter([...services, { method: 'POST', path: '/mix/:id', program: 'echo.lfp' }], fake);
    expect((await r({ method: 'GET', path: '/echo', query: { x: '1' } })).body).toEqual({ x: '1' });
    expect((await r({ method: 'GET', path: '/items/a%20b' })).body).toEqual({ id: 'a b' });
    expect((await r({ method: 'POST', path: '/mix/7', query: { k: 'q', z: 'q' }, body: { z: 9 } })).body).toEqual({ id: '7', k: 'q', z: 9 });
  });
  it('404 unknown path, 405 wrong method with Allow, 400 non-object body, 500 with the message', async () => {
    const r = createServiceRouter([...services, { method: 'GET', path: '/boom', program: 'boom.lfp' }], fake);
    expect((await r({ method: 'GET', path: '/nope' })).status).toBe(404);
    const m = await r({ method: 'GET', path: '/add' });
    expect(m.status).toBe(405);
    expect(m.headers?.Allow).toBe('POST');
    expect((await r({ method: 'POST', path: '/add', body: [1, 2] })).status).toBe(400);
    expect(await r({ method: 'GET', path: '/boom' })).toEqual({ status: 500, body: { error: 'Divide by zero in node n3' } });
  });
  it('ignores a trailing slash and is case-insensitive on the method', async () => {
    const r = createServiceRouter(services, fake);
    expect((await r({ method: 'post', path: '/add/', body: { a: 1, b: 1 } })).status).toBe(200);
  });
  it('rejects bad declarations', () => {
    expect(validateServices([{ method: 'GET', path: 'x', program: '' }, { method: 'GET', path: '/a', program: 'p' }, { method: 'GET', path: '/a', program: 'p' }])).toHaveLength(3);
    expect(() => createServiceRouter([{ method: 'GET', path: 'x', program: 'p' }], fake)).toThrow(/must start with/);
  });
});

let handle: WebServiceHandle | undefined;
afterEach(async () => {
  await handle?.close();
  handle = undefined;
});

describe('startWebService', () => {
  it('serves over HTTP on 127.0.0.1: a JSON body in, outputs out', async () => {
    handle = await startWebService(services, fake);
    expect(handle.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(handle.banner).toBeUndefined();
    const res = await fetch(`${handle.url}/add`, { method: 'POST', body: JSON.stringify({ a: 40, b: 2 }), headers: { 'Content-Type': 'application/json' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(await res.json()).toEqual({ sum: 42 });
    const q = await fetch(`${handle.url}/echo?name=sam&n=2`);
    expect(await q.json()).toEqual({ name: 'sam', n: '2' });
  });
  it('answers 400 for invalid JSON and 413 for an oversize body', async () => {
    handle = await startWebService(services, fake);
    expect((await fetch(`${handle.url}/add`, { method: 'POST', body: '{nope' })).status).toBe(400);
    const big = await fetch(`${handle.url}/add`, { method: 'POST', body: 'x'.repeat(1024 * 1024 + 10) });
    expect(big.status).toBe(413);
  });
  it('rejects a foreign Host header on loopback (DNS rebinding)', async () => {
    handle = await startWebService(services, fake);
    const { request } = await import('node:http');
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: handle!.port, path: '/echo', headers: { Host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
  });
  it('LAN needs a token, shows a banner, and checks the token', async () => {
    await expect(startWebService(services, fake, { lan: true })).rejects.toThrow(/needs a token/);
    handle = await startWebService(services, fake, { lan: true, token: 'tok' });
    expect(handle.banner).toMatch(/open to the network/);
    expect((await fetch(`${handle.url}/echo`)).status).toBe(401);
    expect((await fetch(`${handle.url}/echo`, { headers: { Authorization: 'Bearer tok' } })).status).toBe(200);
    expect((await fetch(`${handle.url}/echo`, { headers: { 'X-Token': 'tok' } })).status).toBe(200);
  });
  it('close stops listening', async () => {
    const h = await startWebService(services, fake);
    await h.close();
    await expect(fetch(`${h.url}/echo`)).rejects.toThrow();
  });
});

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { httpRequest, parseHeaderLines } from './http-client';

let srv: http.Server;
let base = '';
beforeAll(async () => {
  srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.url === '/slow') return void setTimeout(() => res.end('late'), 2000).unref();
      if (req.url === '/missing') {
        res.writeHead(404, { 'X-Reason': 'none' });
        return void res.end('gone');
      }
      res.writeHead(200, { 'X-Seen': String(req.headers['x-custom'] ?? '') });
      res.end(JSON.stringify({ method: req.method, body: Buffer.concat(chunks).toString(), ct: req.headers['content-type'] ?? null }));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
afterAll(() => {
  srv.closeAllConnections();
  srv.close();
});

describe('httpRequest', () => {
  it('GET returns status, body and headers', async () => {
    const r = await httpRequest({ method: 'GET', url: `${base}/x`, headers: ['X-Custom: hi'] });
    expect(r.status).toBe(200);
    expect(r.ok).toBe(true);
    expect(JSON.parse(r.body).method).toBe('GET');
    expect(r.headers).toContain('x-seen: hi');
  });
  it('POST, PUT send the body; DELETE sends none', async () => {
    expect(JSON.parse((await httpRequest({ method: 'POST', url: base, body: '{"a":1}', headers: ['Content-Type: application/json'] })).body)).toMatchObject({ method: 'POST', body: '{"a":1}', ct: 'application/json' });
    expect(JSON.parse((await httpRequest({ method: 'PUT', url: base, body: 'abc' })).body)).toMatchObject({ method: 'PUT', body: 'abc' });
    expect(JSON.parse((await httpRequest({ method: 'DELETE', url: base, body: 'ignored' })).body)).toMatchObject({ method: 'DELETE', body: '' });
  });
  it('an error status is a result, not a throw', async () => {
    const r = await httpRequest({ method: 'GET', url: `${base}/missing` });
    expect(r).toMatchObject({ status: 404, ok: false, body: 'gone' });
  });
  it('times out with a clear message', async () => {
    await expect(httpRequest({ method: 'GET', url: `${base}/slow`, timeoutMs: 100 })).rejects.toThrow(/did not answer within 100 ms/);
  });
  it('abort settles quickly', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 30);
    const t0 = Date.now();
    await expect(httpRequest({ method: 'GET', url: `${base}/slow`, signal: ac.signal })).rejects.toThrow(/Aborted/);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
  it('refused connection and bad urls say so', async () => {
    await expect(httpRequest({ method: 'GET', url: 'http://127.0.0.1:1/' })).rejects.toThrow(/failed/);
    await expect(httpRequest({ method: 'GET', url: 'nope' })).rejects.toThrow(/not a valid URL/);
    await expect(httpRequest({ method: 'GET', url: 'file:///etc/passwd' })).rejects.toThrow(/Only http and https/);
  });
  it('parseHeaderLines rejects a line with no name', () => {
    expect(parseHeaderLines(['A: b', '', 'C:d'])).toEqual({ A: 'b', C: 'd' });
    expect(() => parseHeaderLines(['oops'])).toThrow(/Name: value/);
  });
});

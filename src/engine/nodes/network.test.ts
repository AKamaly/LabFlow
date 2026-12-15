import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { closeAllNet, localSharedUrl, openStreamCount, startLocalSharedServer, stopLocalSharedServer } from '../../io/net/hub';
import { runAsync, testRegistry } from './test-helpers';

const KINDS = ['net.publish', 'net.subscribe', 'stream.open', 'stream.write', 'stream.read', 'stream.close', 'http.get', 'http.post', 'http.put', 'http.delete'];
afterEach(async () => {
  await closeAllNet();
  await stopLocalSharedServer();
});

describe('network nodes', () => {
  it('are all registered', () => {
    for (const k of KINDS) expect(testRegistry().get(k), k).toBeDefined();
  });

  it('publish then subscribe through the local server', async () => {
    const s = await startLocalSharedServer();
    expect(localSharedUrl()).toBe(s.url);
    await runAsync('net.subscribe', {}, { name: 'v', timeoutMs: 10 }); // makes the subscription
    await runAsync('net.publish', { value: 3.3 }, { name: 'v' });
    const r = await runAsync('net.subscribe', {}, { name: 'v', timeoutMs: 2000 });
    expect(r).toMatchObject({ value: 3.3, timedOut: false });
    expect(typeof r.host).toBe('string');
    expect(r.timestamp).toBeGreaterThan(0);
  });

  it('subscribe times out with the default and timedOut', async () => {
    await startLocalSharedServer();
    expect(await runAsync('net.subscribe', {}, { name: 'none', type: 'string', timeoutMs: 40 })).toEqual({ value: '', timestamp: 0, host: '', timedOut: true });
  });

  it('publish checks the value against the declared type; no server gives a plain message', async () => {
    await expect(runAsync('net.publish', { value: 1 }, { name: 'n' })).rejects.toThrow(/Set the server URL/);
    await startLocalSharedServer();
    await expect(runAsync('net.publish', { value: 'x' }, { name: 'n', type: 'f64' })).rejects.toThrow(/expects f64, got string/);
    await expect(runAsync('net.publish', { value: [1, 'a'] }, { name: 'n', type: 'list.f64' })).rejects.toThrow(/expects list.f64/);
  });

  it('wait for new returns each newer value once', async () => {
    await startLocalSharedServer();
    await runAsync('net.publish', { value: 1 }, { name: 'c' });
    const a = await runAsync('net.subscribe', {}, { name: 'c', waitForNew: true, timeoutMs: 2000 });
    expect(a.value).toBe(1);
    expect((await runAsync('net.subscribe', {}, { name: 'c', waitForNew: true, timeoutMs: 40 })).timedOut).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    await runAsync('net.publish', { value: 2 }, { name: 'c' });
    expect((await runAsync('net.subscribe', {}, { name: 'c', waitForNew: true, timeoutMs: 2000 })).value).toBe(2);
  });

  it('stream open, write, read and close, with 1000 items in order', async () => {
    const rd = await runAsync('stream.open', {}, { role: 'reader', listen: true });
    const wr = await runAsync('stream.open', {}, { role: 'writer', port: rd.port });
    expect(openStreamCount()).toBe(2);
    for (let i = 0; i < 1000; i++) await runAsync('stream.write', { stream: wr.stream, value: i });
    const r = await runAsync('stream.read', { stream: rd.stream, count: 1000, timeoutMs: 3000 });
    expect(r.items).toEqual(Array.from({ length: 1000 }, (_, i) => i));
    expect(r.timedOut).toBe(false);
    await runAsync('stream.close', { stream: wr.stream });
    expect((await runAsync('stream.read', { stream: rd.stream, count: 1, timeoutMs: 2000 })).closed).toBe(true);
    await runAsync('stream.close', { stream: rd.stream });
    await runAsync('stream.close', { stream: rd.stream }); // already closed: nothing
    expect(openStreamCount()).toBe(0);
  });

  it('stream nodes refuse an unknown stream and a wrong value type', async () => {
    await expect(runAsync('stream.read', { stream: 'nope' })).rejects.toThrow(/not open/);
    await expect(runAsync('stream.write', { stream: 'nope', value: 'x' }, { type: 'f64' })).rejects.toThrow(/expects f64/);
  });

  describe('http', () => {
    it('http.get against a local test server, and post sends the body', async () => {
      const srv = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          res.writeHead(req.url === '/nf' ? 404 : 200, { 'X-A': String(req.headers['x-a'] ?? '') });
          res.end(`${req.method}:${Buffer.concat(chunks).toString()}`);
        });
      });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
      try {
        const g = await runAsync('http.get', { url: `${base}/a`, headers: ['X-A: 1'] });
        expect(g).toMatchObject({ status: 200, ok: true, body: 'GET:' });
        expect(g.headers).toContain('x-a: 1');
        expect((await runAsync('http.post', { url: base, body: 'hi' })).body).toBe('POST:hi');
        expect((await runAsync('http.put', { url: base, body: 'yo' })).body).toBe('PUT:yo');
        expect((await runAsync('http.delete', { url: base })).body).toBe('DELETE:');
        expect(await runAsync('http.get', { url: `${base}/nf` })).toMatchObject({ status: 404, ok: false });
      } finally {
        srv.closeAllConnections();
        srv.close();
      }
    });
    it('a missing server times out or fails with a message that names the url', async () => {
      await expect(runAsync('http.get', { url: 'http://127.0.0.1:1/' }, { timeoutMs: 500 })).rejects.toThrow(/http:\/\/127\.0\.0\.1:1/);
    });
  });
});

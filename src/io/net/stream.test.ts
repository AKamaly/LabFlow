import { afterEach, describe, expect, it } from 'vitest';
import { StreamEndpoint } from './stream';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});
async function pair(buffer = 1024, readerListens = true) {
  const a = await StreamEndpoint.open({ role: readerListens ? 'reader' : 'writer', listen: true, port: 0, buffer });
  const b = await StreamEndpoint.open({ role: readerListens ? 'writer' : 'reader', listen: false, port: a.port, buffer });
  cleanup.push(() => b.close(), () => a.close());
  return readerListens ? { reader: a, writer: b } : { reader: b, writer: a };
}

describe('stream', () => {
  it('keeps order across 100,000 items with a small buffer, and loses none', async () => {
    const { reader, writer } = await pair(256);
    const N = 100_000;
    const w = (async () => {
      for (let i = 0; i < N; i++) await writer.write(i);
      await writer.close();
    })();
    const got: number[] = [];
    for (;;) {
      const r = await reader.read(1000, 5000);
      got.push(...(r.items as number[]));
      if (r.closed) break;
      expect(r.timedOut).toBe(false);
    }
    await w;
    expect(got.length).toBe(N);
    for (let i = 0; i < N; i++) if (got[i] !== i) throw new Error(`out of order at ${i}: ${got[i]}`);
  }, 60_000);

  it('works with the writer listening and the reader connecting', async () => {
    const { reader, writer } = await pair(16, false);
    await writer.writeMany([1, 'two', [3], { a: 4 }]);
    expect((await reader.read(4, 2000)).items).toEqual([1, 'two', [3], { a: 4 }]);
  });

  it('a slow reader makes the writer wait instead of dropping', async () => {
    const { reader, writer } = await pair(4);
    let written = 0;
    const big = 'x'.repeat(64 * 1024);
    const w = (async () => {
      for (let i = 0; i < 200; i++) {
        await writer.write(big + i);
        written = i + 1;
      }
    })();
    await new Promise((r) => setTimeout(r, 300));
    expect(written).toBeLessThan(200); // blocked by backpressure
    const got: string[] = [];
    while (got.length < 200) got.push(...((await reader.read(10, 3000)).items as string[]));
    await w;
    expect(got.map((s) => Number(s.slice(big.length)))).toEqual(Array.from({ length: 200 }, (_, i) => i));
  }, 30_000);

  it('read times out with what it has, and reports timedOut', async () => {
    const { reader, writer } = await pair();
    await writer.writeMany([1, 2]);
    const r = await reader.read(5, 150);
    expect(r).toEqual({ items: [1, 2], timedOut: true, closed: false });
  });

  it('read reports closed after the writer closes and everything is read', async () => {
    const { reader, writer } = await pair();
    await writer.writeMany([1, 2, 3]);
    await writer.close();
    const r = await reader.read(10, 2000);
    expect(r).toEqual({ items: [1, 2, 3], timedOut: false, closed: true });
    expect((await reader.read(1, 200)).closed).toBe(true);
  });

  it('preserves NaN and Infinity', async () => {
    const { reader, writer } = await pair();
    await writer.writeMany([NaN, Infinity]);
    expect((await reader.read(2, 2000)).items).toEqual([NaN, Infinity]);
  });

  it('abort ends a blocked read', async () => {
    const { reader } = await pair();
    const ac = new AbortController();
    const t0 = Date.now();
    const p = reader.read(1, 10_000, ac.signal);
    setTimeout(() => ac.abort(), 30);
    await expect(p).rejects.toThrow(/Aborted/);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('a reader that never gets a peer times out with a plain message', async () => {
    const r = await StreamEndpoint.open({ role: 'reader', listen: true, port: 0 });
    cleanup.push(() => r.close());
    await expect(r.read(1, 80)).rejects.toThrow(/No stream peer/);
  });

  it('connect to a closed port says so', async () => {
    const probe = await StreamEndpoint.open({ role: 'reader', listen: true, port: 0 });
    const port = probe.port;
    await probe.close();
    await expect(StreamEndpoint.open({ role: 'writer', listen: false, port })).rejects.toThrow(/Cannot connect the stream/);
  });

  it('wrong role calls are refused', async () => {
    const { reader, writer } = await pair();
    await expect(reader.write(1)).rejects.toThrow(/is a reader/);
    await expect(writer.read(1, 10)).rejects.toThrow(/is a writer/);
    await expect(reader.read(0, 10)).rejects.toThrow(/at least 1/);
  });

  it('token: listening off-loopback needs one; a wrong token is dropped; the right one works', async () => {
    await expect(StreamEndpoint.open({ role: 'reader', listen: true, host: '0.0.0.0', port: 0 })).rejects.toThrow(/Set a token/);
    const r = await StreamEndpoint.open({ role: 'reader', listen: true, port: 0, token: 'k' });
    cleanup.push(() => r.close());
    const bad = await StreamEndpoint.open({ role: 'writer', listen: false, port: r.port, token: 'wrong' });
    await bad.write(1).catch(() => {});
    await new Promise((x) => setTimeout(x, 100));
    await bad.close();
    const good = await StreamEndpoint.open({ role: 'writer', listen: false, port: r.port, token: 'k' });
    cleanup.push(() => good.close());
    await good.write(42);
    expect((await r.read(1, 2000)).items).toEqual([42]);
  });
});

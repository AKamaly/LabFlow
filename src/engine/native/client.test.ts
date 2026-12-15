import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHostPath, NativeHost } from './client';
import type { NativeCallResult, NativeSignature } from './protocol';
import { buildFixture, LIBC } from './test-fixture';

const host = new NativeHost();
afterAll(() => host.dispose());

const call = (sig: Partial<NativeSignature> & { lib: string; symbol: string }, values: unknown[] = [], signal?: AbortSignal) =>
  host.request(
    { t: 'native', sig: { ret: 'i32', args: [], callConv: 'cdecl', ...sig }, values },
    { signal, crashMessage: `The library ${sig.lib} crashed in ${sig.symbol}.` },
  ) as Promise<NativeCallResult>;

describe('native host: libc', () => {
  it('strlen("abc") is 3, by path and by the libc name', async () => {
    const sig = { symbol: 'strlen', ret: 'u32' as const, args: [{ name: 's', type: 'cstr' as const, dir: 'in' as const }] };
    expect((await call({ lib: LIBC, ...sig }, ['abc'])).ret).toBe(3);
    expect((await call({ lib: 'libc', ...sig }, ['abc'])).ret).toBe(3);
  });
  it('a missing library or symbol is an error, not a crash', async () => {
    await expect(call({ lib: '/nope/libmissing.dylib', symbol: 'x' })).rejects.toThrow('Could not load the library /nope/libmissing.dylib');
    const pid = host.pid;
    await expect(call({ lib: LIBC, symbol: 'lf_no_such_function' })).rejects.toThrow('has no usable function lf_no_such_function');
    expect(host.pid).toBe(pid);
  });
});

const fx = buildFixture();
if ('skip' in fx) console.warn(`SKIPPED native fixture tests: ${fx.skip}`);

describe.skipIf('skip' in fx)('native host: fixture library', () => {
  const lib = 'lib' in fx ? fx.lib : '';

  it('passes scalars, out and inout pointers, buffers, 64-bit values, text and pointers', async () => {
    expect((await call({ lib, symbol: 'lf_add', args: [{ name: 'a', type: 'i32', dir: 'in' }, { name: 'b', type: 'i32', dir: 'in' }] }, [2, 3])).ret).toBe(5);
    expect((await call({ lib, symbol: 'lf_umax', ret: 'u32' })).ret).toBe(4294967295);
    expect((await call({ lib, symbol: 'lf_scale', ret: 'f64', args: [{ name: 'x', type: 'f64', dir: 'in' }, { name: 'k', type: 'f32', dir: 'in' }] }, [2, 1.5])).ret).toBe(3);
    const out = await call({ lib, symbol: 'lf_out', ret: 'void', args: [{ name: 'io', type: 'i32', dir: 'inout' }, { name: 'd', type: 'f64', dir: 'out' }] }, [1]);
    expect(out).toEqual({ ret: undefined, outs: { io: 42, d: 2.5 } });
    const buf = await call({ lib, symbol: 'lf_fill', args: [{ name: 'buf', type: 'buffer', dir: 'inout', size: 4 }, { name: 'n', type: 'i32', dir: 'in' }] }, [[10, 10], 4]);
    expect(buf).toEqual({ ret: 4, outs: { buf: [11, 12, 3, 4] } });
    expect((await call({ lib, symbol: 'lf_big', ret: 'i64', args: [{ name: 'x', type: 'i64', dir: 'in' }] }, [2 ** 40])).ret).toBe(2 ** 41);
    expect((await call({ lib, symbol: 'lf_hello', ret: 'cstr' })).ret).toBe('hello');
    const p = (await call({ lib, symbol: 'lf_ptr', ret: 'ptr' })).ret as number;
    expect(typeof p).toBe('number');
    expect((await call({ lib, symbol: 'lf_deref', args: [{ name: 'p', type: 'ptr', dir: 'in' }] }, [p])).ret).toBe(5);
    const inf = (sign: number) => call({ lib, symbol: 'lf_inf', ret: 'f64', args: [{ name: 's', type: 'i32', dir: 'in' }] }, [sign]).then((r) => r.ret);
    expect(await inf(1)).toBe(Infinity);
    expect(await inf(-1)).toBe(-Infinity);
    expect(await inf(0)).toBeNaN();
  });

  it('a crashing library ends only the host; the next call starts a new one', async () => {
    const before = (await call({ lib, symbol: 'lf_add', args: [{ name: 'a', type: 'i32', dir: 'in' }, { name: 'b', type: 'i32', dir: 'in' }] }, [1, 1])).ret;
    expect(before).toBe(2);
    const pid = host.pid;
    await expect(call({ lib, symbol: 'lf_crash' })).rejects.toThrow(`The library ${lib} crashed in lf_crash.`);
    expect(host.pid).toBeUndefined();
    const after = await call({ lib, symbol: 'lf_add', args: [{ name: 'a', type: 'i32', dir: 'in' }, { name: 'b', type: 'i32', dir: 'in' }] }, [20, 22]);
    expect(after.ret).toBe(42);
    expect(host.pid).not.toBe(pid);
  }, 30_000);

  it('abort during a long native call settles at once and kills the host', async () => {
    const ac = new AbortController();
    const t0 = performance.now();
    const p = call({ lib, symbol: 'lf_sleep', args: [{ name: 'ms', type: 'i32', dir: 'in' }] }, [5000], ac.signal);
    setTimeout(() => ac.abort(), 50);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(performance.now() - t0).toBeLessThan(1000);
    expect((await call({ lib, symbol: 'lf_sleep', args: [{ name: 'ms', type: 'i32', dir: 'in' }] }, [1])).ret).toBe(1);
  }, 30_000);
});

describe('native host script lookup', () => {
  it('finds out/main/native-host.js from a bundled chunk in out/main/chunks', () => {
    const root = mkdtempSync(join(tmpdir(), 'lf-host-path-'));
    try {
      mkdirSync(join(root, 'out/main/chunks'), { recursive: true });
      writeFileSync(join(root, 'out/main/native-host.js'), '');
      expect(defaultHostPath(join(root, 'out/main/chunks'))).toBe(join(root, 'out/main/chunks/../native-host.js'));
      expect(defaultHostPath(join(root, 'out/main'))).toBe(join(root, 'out/main/native-host.js'));
      expect(() => defaultHostPath(join(root, 'elsewhere'))).toThrow('The native host script is missing from this build.');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { nativeHost } from '../native/client';
import { NO_DOTNET_MAC, NO_DOTNET_WINDOWS, setDotnetAdapter, UnavailableDotnet, detectDotnet, type DotnetAdapter } from '../native/dotnet';
import { packMayUse, requiredPermission } from '../native/policy';
import type { DotnetResult } from '../native/protocol';
import { buildFixture, LIBC } from '../native/test-fixture';
import { parseConfig, resolvePorts } from '../registry';
import { runAsync, testRegistry } from './test-helpers';

afterAll(() => nativeHost().dispose());

const strlen = { lib: LIBC, symbol: 'strlen', ret: 'u32', args: [{ name: 's', type: 'cstr', dir: 'in' }] };

describe('native.call', () => {
  it('libc strlen of "abc" returns 3', async () => {
    expect(await runAsync('native.call', { s: 'abc' }, strlen)).toEqual({ ret: 3 });
  });

  it('arg types are validated at compile time', () => {
    const def = testRegistry().get('native.call')!;
    const bad = (cfg: Record<string, unknown>) => {
      const r = parseConfig(def, cfg);
      if (r.ok) throw new Error(`accepted ${JSON.stringify(cfg)}`);
      return r.error;
    };
    expect(bad({ ...strlen, args: [{ name: 's', type: 'i128', dir: 'in' }] })).toContain('args.0.type');
    expect(bad({ ...strlen, args: [{ name: 's', type: 'cstr', dir: 'out' }] })).toContain('can only be an input');
    expect(bad({ ...strlen, args: [{ name: 'b', type: 'buffer', dir: 'out' }] })).toContain('needs a size');
    expect(bad({ ...strlen, args: [{ name: 'a', type: 'i32' }, { name: 'a', type: 'f64' }] })).toContain('used twice');
    expect(bad({ ...strlen, args: [{ name: 'ret', type: 'i32' }] })).toContain('taken by the return value');
    expect(bad({ ...strlen, args: [{ name: '2x', type: 'i32' }] })).toContain('plain identifier');
    expect(bad({ ...strlen, ret: 'buffer' })).toContain('ret');
    expect(bad({ ...strlen, symbol: 'str len' })).toContain('valid C name');
    expect(bad({ ...strlen, lib: '' })).toContain('Choose a library');
    // The compiler sees the same error through port resolution.
    expect(resolvePorts(def, { ...strlen, args: [{ name: 's', type: 'nope' }] }, {})).toMatchObject({ error: expect.stringContaining('native.call: bad config') });
  });

  it('ports follow the signature', () => {
    const def = testRegistry().get('native.call')!;
    const cfg = {
      lib: 'x', symbol: 'f', ret: 'i64',
      args: [
        { name: 'a', type: 'i32' }, { name: 'u', type: 'u32', dir: 'inout' }, { name: 'd', type: 'f64', dir: 'out' },
        { name: 'buf', type: 'buffer', dir: 'out', size: 8 }, { name: 'p', type: 'ptr' }, { name: 's', type: 'cstr' },
      ],
    };
    const r = resolvePorts(def, cfg, {});
    if ('error' in r) throw new Error(r.error);
    expect(r.inputs.map((p) => [p.id, p.type.k])).toEqual([['a', 'i32'], ['u', 'u32'], ['p', 'f64'], ['s', 'string']]);
    expect(r.outputs.map((p) => [p.id, p.type])).toEqual([
      ['ret', { k: 'f64' }], ['u', { k: 'u32' }], ['d', { k: 'f64' }], ['buf', { k: 'array', of: { k: 'u32' } }],
    ]);
    const v = resolvePorts(def, { lib: 'x', symbol: 'g' }, {});
    expect(v).toMatchObject({ inputs: [], outputs: [] });
  });

  it('needs the native pack permission', () => {
    expect(requiredPermission('native.call')).toBe('native');
    expect(requiredPermission('dotnet.call')).toBe('native');
    expect(requiredPermission('num.add')).toBeNull();
    expect(packMayUse('native.call', ['files'])).toBe(false);
    expect(packMayUse('native.call', ['native'])).toBe(true);
    expect(packMayUse('num.add', [])).toBe(true);
  });
});

const fx = buildFixture();
if ('skip' in fx) console.warn(`SKIPPED native.call crash test: ${fx.skip}`);

describe.skipIf('skip' in fx)('native.call with the fixture library', () => {
  const lib = 'lib' in fx ? fx.lib : '';
  it('a crashing fixture library is contained: the node fails with a plain message, the engine lives', async () => {
    await expect(runAsync('native.call', {}, { lib, symbol: 'lf_crash', ret: 'i32' })).rejects.toThrow(`The library ${lib} crashed in lf_crash.`);
    expect(process.pid).toBeGreaterThan(0);   // still here: the crash happened in the host process
    const add = { lib, symbol: 'lf_add', ret: 'i32', args: [{ name: 'a', type: 'i32' }, { name: 'b', type: 'i32' }] };
    expect(await runAsync('native.call', { a: 40, b: 2 }, add)).toEqual({ ret: 42 });
  }, 30_000);
  it('out and inout values come back on their own outputs', async () => {
    const cfg = { lib, symbol: 'lf_out', ret: 'void', args: [{ name: 'io', type: 'i32', dir: 'inout' }, { name: 'd', type: 'f64', dir: 'out' }] };
    expect(await runAsync('native.call', { io: 1 }, cfg)).toEqual({ io: 42, d: 2.5 });
  });
  it('abort ends a blocked call', async () => {
    const ac = new AbortController();
    const p = runAsync('native.call', { ms: 5000 }, { lib, symbol: 'lf_sleep', ret: 'i32', args: [{ name: 'ms', type: 'i32' }] }, { signal: ac.signal });
    setTimeout(() => ac.abort(), 30);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  }, 30_000);
});

class FakeDotnet implements DotnetAdapter {
  log: unknown[] = [];
  objects = new Map<string, Record<string, unknown>>();
  status() {
    return { ok: true as const, library: 'fake', runtime: 'fake' };
  }
  async create(t: { type?: string; args: unknown[] }): Promise<DotnetResult> {
    this.log.push(['new', t.type, t.args]);
    const handle = `h${this.objects.size + 1}`;
    this.objects.set(handle, { Name: String(t.args[0] ?? '') });
    return { kind: 'object', handle, typeName: t.type ?? '' };
  }
  async call(t: { handle?: string; type?: string; method: string; args: unknown[] }): Promise<DotnetResult> {
    this.log.push(['call', t.handle ?? t.type, t.method, t.args]);
    if (t.method === 'Max') return { kind: 'value', value: Math.max(...(t.args as number[])) };
    if (t.method === 'Clone') return { kind: 'object', handle: 'h9', typeName: 'X' };
    return { kind: 'value', value: `${this.objects.get(t.handle!)?.Name}!` };
  }
  async get(t: { handle?: string; name: string }): Promise<DotnetResult> {
    return { kind: 'value', value: this.objects.get(t.handle!)?.[t.name] ?? null };
  }
  async set(t: { handle?: string; name: string; value: unknown }): Promise<void> {
    this.objects.get(t.handle!)![t.name] = t.value;
  }
}

describe('.NET nodes', () => {
  afterEach(() => setDotnetAdapter(undefined));

  it('new, set, get and call go through the adapter', async () => {
    const fake = new FakeDotnet();
    setDotnetAdapter(fake);
    const { object } = await runAsync('dotnet.new', { name: 'a' }, { type: 'Acme.Widget', params: [{ name: 'name', type: 'string' }] });
    expect(object).toBe('h1');
    expect(await runAsync('dotnet.set', { object, value: 'b' }, { type: 'Acme.Widget', property: 'Name', valueType: 'string' })).toEqual({ object });
    expect(await runAsync('dotnet.get', { object }, { type: 'Acme.Widget', property: 'Name', valueType: 'string' })).toEqual({ object, value: 'b' });
    expect(await runAsync('dotnet.call', { object }, { type: 'Acme.Widget', method: 'Shout', ret: 'string' })).toEqual({ object, ret: 'b!' });
    expect(await runAsync('dotnet.call', { a: 3, b: 7 }, { type: 'System.Math', method: 'Max', static: true, ret: 'i32', params: [{ name: 'a', type: 'i32' }, { name: 'b', type: 'i32' }] })).toEqual({ ret: 7 });
    expect(fake.log).toContainEqual(['call', 'System.Math', 'Max', [3, 7]]);
  });

  it('a result of the wrong kind is a plain error', async () => {
    setDotnetAdapter(new FakeDotnet());
    await expect(runAsync('dotnet.call', { object: 'h1' }, { type: 'X', method: 'Clone', ret: 'f64' })).rejects.toThrow('gave an object, not a number');
    await expect(runAsync('dotnet.call', { a: 1.5, b: 2.5 }, { type: 'System.Math', method: 'Max', static: true, ret: 'i32', params: [{ name: 'a', type: 'f64' }, { name: 'b', type: 'f64' }] })).rejects.toThrow('not a whole number');
  });

  it('ports: instance members take and pass on the object, static ones do not', () => {
    const reg = testRegistry();
    expect(resolvePorts(reg.get('dotnet.call')!, { type: 'T', method: 'M', ret: 'f64', params: [{ name: 'x', type: 'f64' }] }, {})).toMatchObject({
      inputs: [{ id: 'object' }, { id: 'x' }], outputs: [{ id: 'object' }, { id: 'ret', type: { k: 'f64' } }],
    });
    expect(resolvePorts(reg.get('dotnet.get')!, { type: 'T', property: 'P', static: true, valueType: 'bool' }, {})).toMatchObject({
      inputs: [], outputs: [{ id: 'value', type: { k: 'bool' } }],
    });
    expect(parseConfig(reg.get('dotnet.call')!, { type: 'T', method: 'M', static: true }).ok).toBe(true);
    expect(parseConfig(reg.get('dotnet.call')!, { method: 'M', static: true }).ok).toBe(false);
  });

  it('without a runtime every node fails with one plain message', async () => {
    setDotnetAdapter(new UnavailableDotnet(NO_DOTNET_MAC));
    await expect(runAsync('dotnet.new', {}, { type: 'System.Version' })).rejects.toThrow(NO_DOTNET_MAC);
    await expect(runAsync('dotnet.get', { object: 'h' }, { type: 'T', property: 'P' })).rejects.toThrow('not installed on this Mac');
  });

  it('detection: Windows needs electron-edge-js; a machine with no runtime says so', () => {
    expect(detectDotnet('win32').status()).toEqual({ ok: false, message: NO_DOTNET_WINDOWS });
    const none = detectDotnet('darwin', { PATH: '/nowhere', DOTNET_ROOT: '/nowhere' });
    // This Mac may have a runtime in a standard place; only assert the message when it does not.
    const s = none.status();
    if (!s.ok) expect(s.message).toBe(NO_DOTNET_MAC);
  });
});

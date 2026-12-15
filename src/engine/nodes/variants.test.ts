import { describe, expect, it } from 'vitest';
import { parseConfig, resolvePorts } from '../registry';
import { makeCtx, run, testRegistry } from './test-helpers';

const V = { k: 'variant' } as const;
const toV = (value: unknown, type?: unknown) => run('var.to', { value }, type ? { type } : {}).variant;

describe('variants', () => {
  it('a round trip keeps type and value', () => {
    const rec = { k: 'record', fields: [{ name: 'v', type: { k: 'f64' } }, { name: 'ok', type: { k: 'bool' } }] };
    const v = toV({ v: 1.5, ok: true }, rec);
    expect(v.type).toEqual(rec);
    expect(run('var.from', { variant: v }, { type: rec })).toEqual({ value: { v: 1.5, ok: true }, errOut: { status: false, code: 0, source: '' } });
    const n = toV(7, { k: 'i32' });
    expect(run('var.from', { variant: n }, { type: { k: 'i32' } }).value).toBe(7);
    expect(run('var.from', { variant: n }, { type: { k: 'f64' } }).value).toBe(7);
    expect(run('var.typeOf', { variant: n })).toEqual({ label: 'integer', kind: 'i32' });
  });

  it('without a type setting, var.to reads the value shape', () => {
    expect(toV('abc').type).toEqual({ k: 'string' });
    expect(toV([1, 2]).type).toEqual({ k: 'array', of: { k: 'f64' } });
  });

  it('a mismatch gives 5701 and the default value', () => {
    const v = toV('abc', { k: 'string' });
    const out = run('var.from', { variant: v }, { type: { k: 'f64' } });
    expect(out.value).toBe(0);
    expect(out.errOut).toMatchObject({ status: true, code: 5701 });
    expect(out.errOut.source).toContain('text');
    expect(run('var.from', { variant: 5 }, { type: { k: 'f64' } }).errOut.code).toBe(5701);
  });

  it('an incoming error passes through without converting', () => {
    const errIn = { status: true, code: 42, source: 'upstream' };
    expect(run('var.from', { variant: toV(1), errIn }, { type: { k: 'f64' } })).toEqual({ value: 0, errOut: errIn });
  });

  it('attributes: set, get, names, delete', () => {
    let v = toV(1);
    let r = run('var.setAttr', { variant: v, name: 'unit', value: 'V' });
    expect(r.replaced).toBe(false);
    v = r.variant;
    r = run('var.setAttr', { variant: v, name: 'unit', value: 'mV' });
    expect(r.replaced).toBe(true);
    const v2 = r.variant;
    expect(run('var.getAttr', { variant: v, name: 'unit' }, { type: { k: 'string' } })).toMatchObject({ value: 'V', found: true });
    expect(run('var.getAttr', { variant: v2, name: 'unit' }, { type: { k: 'string' } })).toMatchObject({ value: 'mV', found: true });
    expect(run('var.getAttr', { variant: v2, name: 'gain', default: 2.5 }, { type: { k: 'f64' } })).toMatchObject({ value: 2.5, found: false });
    expect(run('var.getAttr', { variant: v2, name: 'gain' }, { type: { k: 'f64' } })).toMatchObject({ value: 0, found: false });
    const v3 = run('var.setAttr', { variant: v2, name: 'gain', value: 3 }).variant;
    expect(run('var.attrNames', { variant: v3 }).names).toEqual(['gain', 'unit']);
    const del = run('var.deleteAttr', { variant: v3, name: 'unit' });
    expect(del.found).toBe(true);
    expect(run('var.attrNames', { variant: del.variant }).names).toEqual(['gain']);
    expect(run('var.deleteAttr', { variant: del.variant, name: 'nope' }).found).toBe(false);
    const all = run('var.deleteAttr', { variant: v3, name: '' });
    expect(all.found).toBe(true);
    expect(run('var.attrNames', { variant: all.variant }).names).toEqual([]);
    // Setting attributes never changes the value or the earlier variant.
    expect(run('var.from', { variant: v3 }, { type: { k: 'f64' } }).value).toBe(1);
    expect(v.attrs).toEqual({ unit: 'V' });
  });

  it('a typed get of a stored value of another type gives 5701, and stored variants unwrap', () => {
    const v = run('var.setAttr', { variant: toV(0), name: 'n', value: 'text' }).variant;
    const out = run('var.getAttr', { variant: v, name: 'n', default: 9 }, { type: { k: 'f64' } });
    expect(out).toMatchObject({ value: 9, found: true, errOut: { status: true, code: 5701 } });
    const inner = toV(4, { k: 'i32' });
    const w = run('var.setAttr', { variant: toV(0), name: 'n', value: inner }).variant;
    expect(run('var.getAttr', { variant: w, name: 'n' }, { type: { k: 'f64' } })).toMatchObject({ value: 4, found: true, errOut: { status: false } });
  });

  it('a plain variant from a file works with every node', () => {
    const plain = { type: { k: 'f64' }, value: 2, attrs: { a: 1 } };
    expect(run('var.getAttr', { variant: plain, name: 'a' }, { type: { k: 'f64' } }).value).toBe(1);
    expect(run('var.attrNames', { variant: plain }).names).toEqual(['a']);
  });

  it('setAttr needs a name', () => {
    expect(() => run('var.setAttr', { variant: toV(1), name: '', value: 1 })).toThrow('needs a name');
  });

  it('ports resolve with the configured type', () => {
    const reg = testRegistry();
    expect(resolvePorts(reg.get('var.from')!, { type: { k: 'string' } }, { variant: V })).toMatchObject({
      outputs: [{ id: 'value', type: { k: 'string' } }, { id: 'errOut', type: { k: 'error' } }],
    });
    expect(resolvePorts(reg.get('var.to')!, {}, { value: { k: 'f64' } })).toMatchObject({ outputs: [{ id: 'variant', type: V }] });
    expect(resolvePorts(reg.get('var.getAttr')!, { type: { k: 'bool' } }, { variant: V, name: { k: 'string' } })).toMatchObject({
      outputs: [{ id: 'value', type: { k: 'bool' } }, { id: 'found', type: { k: 'bool' } }, { id: 'errOut' }],
    });
    expect(parseConfig(reg.get('var.from')!, { type: { k: 'nope' } }).ok).toBe(false);
  });

  it('attributes work as a lookup table with 10,000 keys in under 50 ms', () => {
    const reg = testRegistry();
    const set = reg.get('var.setAttr')!;
    const get = reg.get('var.getAttr')!;
    const getCfg = parseConfig(get, { type: { k: 'f64' } });
    if (!getCfg.ok) throw new Error(getCfg.error);
    const ctx = makeCtx();
    const N = 10_000;
    // One pass: 10,000 sets, then 10,000 lookups in scrambled order. Returns wall time in ms.
    const pass = (): number => {
      const t0 = performance.now();
      let v = run('var.to', { value: 0 }).variant;
      for (let i = 0; i < N; i++) v = (set.evaluate({ variant: v, name: `key${i}`, value: i }, ctx, {}) as Record<string, unknown>).variant;
      let sum = 0;
      for (let i = 0; i < N; i++) {
        const r = get.evaluate({ variant: v, name: `key${(i * 7919) % N}` }, ctx, getCfg.config) as Record<string, unknown>;
        if (!r.found) throw new Error('missing key');
        sum += r.value as number;
      }
      const ms = performance.now() - t0;
      expect(sum).toBe((N * (N - 1)) / 2);
      return ms;
    };
    // The full suite runs files in parallel (and spawns compilers and .NET), so take the best of three
    // passes after a warm-up: that measures the table, not CPU contention.
    pass();
    const ms = Math.min(pass(), pass(), pass());
    expect(ms).toBeLessThan(50);
  });
});

import { describe, expect, it } from 'vitest';
import { dataTypeSchema } from '../model/schema';
import { AttrTable, attrTable, inferType, isVariant, makeVariant, toPlainValue, valueMatches } from './variant';

describe('AttrTable', () => {
  it('set and delete give new tables and leave the old ones unchanged', () => {
    const a = AttrTable.empty();
    const b = a.set('x', 1);
    const c = b.set('y', 2);
    const d = c.delete('x');
    expect(a.size).toBe(0);
    expect(b.get('x')).toBe(1);
    expect(b.has('y')).toBe(false);
    expect(c.keys()).toEqual(['x', 'y']);
    expect(d.keys()).toEqual(['y']);
    // Reading an old version after newer ones still sees its own contents.
    expect(b.toObject()).toEqual({ x: 1 });
    expect(c.toObject()).toEqual({ x: 1, y: 2 });
    expect(a.has('x')).toBe(false);
  });
  it('branches from one version stay independent', () => {
    const base = AttrTable.from({ k: 'base' });
    const left = base.set('k', 'left');
    const right = base.set('k', 'right').set('r', true);
    expect(left.get('k')).toBe('left');
    expect(right.get('k')).toBe('right');
    expect(base.get('k')).toBe('base');
    expect(left.has('r')).toBe(false);
    expect(right.size).toBe(2);
  });
  it('a long chain re-roots without deep recursion', () => {
    let t = AttrTable.empty();
    const first = t.set('k0', 0);
    t = first;
    for (let i = 1; i < 50_000; i++) t = t.set(`k${i}`, i);
    expect(first.size).toBe(1);
    expect(first.get('k0')).toBe(0);
    expect(t.size).toBe(50_000);
  });
  it('keys sort by code point, and __proto__ is an ordinary name', () => {
    const t = AttrTable.empty().set('b', 1).set('a', 2).set('__proto__', 3);
    expect(t.keys()).toEqual(['__proto__', 'a', 'b']);
    const o = t.toObject();
    expect(Object.keys(o)).toContain('__proto__');
    expect(Object.getPrototypeOf(o)).toBe(Object.prototype);
  });
});

describe('variant values', () => {
  it('makeVariant serializes as plain data, attributes included', () => {
    const v = makeVariant({ k: 'f64' }, 2, AttrTable.empty().set('unit', 'V'));
    const plain = { type: { k: 'f64' }, value: 2, attrs: { unit: 'V' } };
    expect(v.attrs).toEqual({ unit: 'V' });
    expect(JSON.parse(JSON.stringify(v))).toEqual(plain);
    expect(toPlainValue(v)).toEqual(plain);
    expect(structuredClone(toPlainValue({ list: [v], n: 1 }))).toEqual({ list: [plain], n: 1 });
    // Without toPlainValue a clone keeps type and value but drops attrs; it still counts as a variant.
    const raw = structuredClone(v) as unknown;
    expect(raw).toEqual({ type: { k: 'f64' }, value: 2 });
    expect(isVariant(raw)).toBe(true);
  });
  it('toPlainValue leaves values without variants untouched', () => {
    const arr = [1, { a: [2] }];
    expect(toPlainValue(arr)).toBe(arr);
    expect(toPlainValue('x')).toBe('x');
  });
  it('a plain variant (from a file or another process) gets a table on demand', () => {
    const plain = { type: { k: 'string' as const }, value: 'x', attrs: { a: 1 } };
    expect(isVariant(plain)).toBe(true);
    expect(attrTable(plain).get('a')).toBe(1);
    expect(isVariant({ value: 1 })).toBe(false);
    expect(isVariant(null)).toBe(false);
  });
  it('inferType reads a value shape', () => {
    expect(inferType(1)).toEqual({ k: 'f64' });
    expect(inferType('s')).toEqual({ k: 'string' });
    expect(inferType([true])).toEqual({ k: 'array', of: { k: 'bool' } });
    expect(inferType({ a: 1, b: 'x' })).toEqual({ k: 'record', fields: [{ name: 'a', type: { k: 'f64' } }, { name: 'b', type: { k: 'string' } }] });
    expect(inferType({ status: true, code: 1, source: '' })).toEqual({ k: 'error' });
    expect(inferType({ t0: 0, dt: 1, y: [] })).toEqual({ k: 'waveform' });
    expect(inferType(makeVariant({ k: 'f64' }, 1))).toEqual({ k: 'variant' });
    expect(inferType(undefined)).toEqual({ k: 'void' });
  });
  it('valueMatches checks a value against a type', () => {
    expect(valueMatches(3, { k: 'i32' })).toBe(true);
    expect(valueMatches(3.5, { k: 'i32' })).toBe(false);
    expect(valueMatches(-1, { k: 'u32' })).toBe(false);
    expect(valueMatches('a', { k: 'f64' })).toBe(false);
    expect(valueMatches([1, 2], { k: 'array', of: { k: 'f64' } })).toBe(true);
    expect(valueMatches([1, 'x'], { k: 'array', of: { k: 'f64' } })).toBe(false);
    expect(valueMatches({ a: 1 }, { k: 'record', fields: [{ name: 'a', type: { k: 'f64' } }] })).toBe(true);
    expect(valueMatches({}, { k: 'record', fields: [{ name: 'a', type: { k: 'f64' } }] })).toBe(false);
    expect(valueMatches(2, { k: 'enum', items: ['a', 'b'] })).toBe(false);
    expect(valueMatches(makeVariant({ k: 'f64' }, 1), { k: 'variant' })).toBe(true);
  });
  it('the file schema accepts the variant type', () => {
    expect(dataTypeSchema.parse({ k: 'variant' })).toEqual({ k: 'variant' });
    expect(dataTypeSchema.parse({ k: 'array', of: { k: 'variant' } })).toEqual({ k: 'array', of: { k: 'variant' } });
  });
});

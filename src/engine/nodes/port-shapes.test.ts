// Output types of real nodes after port resolution (F1): compare results follow the list depth of their inputs,
// and division, square root and power give floats.
import { describe, expect, it } from 'vitest';
import type { DataType } from '../../shared/types/datatype';
import { resolvePorts } from '../registry';
import { testRegistry } from './test-helpers';

const f64: DataType = { k: 'f64' };
const i32: DataType = { k: 'i32' };
const bool: DataType = { k: 'bool' };
const str: DataType = { k: 'string' };
const list = (of: DataType): DataType => ({ k: 'array', of });

function outTypes(kind: string, ins: Record<string, DataType>, config: Record<string, unknown> = {}): Record<string, DataType> {
  const r = resolvePorts(testRegistry().get(kind)!, config, ins);
  if ('error' in r) throw new Error(r.error);
  return Object.fromEntries(r.outputs.map((p) => [p.id, p.type]));
}

describe('compare outputs follow the list depth', () => {
  for (const kind of ['cmp.gt', 'cmp.ge', 'cmp.lt', 'cmp.le']) {
    it(`${kind}`, () => {
      expect(outTypes(kind, { a: f64, b: f64 }).value).toEqual(bool);
      expect(outTypes(kind, { a: list(f64), b: f64 }).value).toEqual(list(bool));
      expect(outTypes(kind, { a: i32, b: list(list(f64)) }).value).toEqual(list(list(bool)));
    });
  }
  for (const kind of ['cmp.eq', 'cmp.ne']) {
    it(`${kind}`, () => {
      expect(outTypes(kind, { a: str, b: str }).value).toEqual(bool);
      expect(outTypes(kind, { a: list(f64), b: list(f64) }).value).toEqual(list(bool));
    });
  }
  it('cmp.inRange', () => {
    expect(outTypes('cmp.inRange', { lo: f64, x: list(f64), hi: f64 })).toEqual({ inRange: list(bool), coerced: list(f64) });
    expect(outTypes('cmp.inRange', { lo: f64, x: f64, hi: f64 })).toEqual({ inRange: bool, coerced: f64 });
  });
});

describe('division, square root and power give floats', () => {
  it('num.div of integers is f64', () => {
    expect(outTypes('num.div', { a: i32, b: i32 }).value).toEqual(f64);
    expect(outTypes('num.div', { a: list(i32), b: i32 }).value).toEqual(list(f64));
  });
  it('num.div keeps long integers and complex numbers', () => {
    expect(outTypes('num.div', { a: { k: 'i64' }, b: { k: 'i64' } }).value).toEqual({ k: 'i64' });
    expect(outTypes('num.div', { a: { k: 'c128' }, b: f64 }).value).toEqual({ k: 'c128' });
  });
  it('num.sqrt and num.pow of integers are f64', () => {
    expect(outTypes('num.sqrt', { x: i32 }).value).toEqual(f64);
    expect(outTypes('num.sqrt', { x: list(i32) }).value).toEqual(list(f64));
    expect(outTypes('num.pow', { a: i32, b: i32 }).value).toEqual(f64);
    expect(outTypes('num.pow', { a: list(i32), b: f64 }).value).toEqual(list(f64));
  });
});

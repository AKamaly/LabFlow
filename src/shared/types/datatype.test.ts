import { describe, expect, it } from 'vitest';
import { dataTypeSchema } from '../model/schema';
import {
  arrayDepth,
  coerce,
  defaultValue,
  isAssignable,
  typeEquals,
  typeLabel,
  isNumericScalar,
  numericJoin,
  wireClass,
  type DataType,
} from './datatype';

describe('datatype', () => {
  it('integers coerce to f64, not back', () => {
    expect(isAssignable({ k: 'i32' }, { k: 'f64' })).toBe('coerce');
    expect(isAssignable({ k: 'f64' }, { k: 'i32' })).toBe(false);
  });
  it('arrays inherit element assignability', () => {
    expect(isAssignable({ k: 'array', of: { k: 'i32' } }, { k: 'array', of: { k: 'f64' } })).toBe('coerce');
    expect(isAssignable({ k: 'array', of: { k: 'string' } }, { k: 'array', of: { k: 'f64' } })).toBe(false);
  });
  it('records need the same field names in the same order', () => {
    const a: DataType = { k: 'record', fields: [{ name: 'v', type: { k: 'f64' } }] };
    expect(isAssignable(a, { k: 'record', fields: [{ name: 'w', type: { k: 'f64' } }] })).toBe(false);
  });
  it('defaults', () => {
    expect(defaultValue({ k: 'error' })).toEqual({ status: false, code: 0, source: '' });
    expect(defaultValue({ k: 'waveform' })).toEqual({ t0: 0, dt: 1, y: [] });
    expect(defaultValue({ k: 'record', fields: [{ name: 'a', type: { k: 'bool' } }] })).toEqual({ a: false });
  });
  it('labels and classes', () => {
    expect(typeLabel({ k: 'array', of: { k: 'f64' } })).toBe('list of number');
    expect(wireClass({ k: 'array', of: { k: 'i32' } })).toBe('number');
    expect(arrayDepth({ k: 'array', of: { k: 'array', of: { k: 'bool' } } })).toBe(2);
  });
  it('coerce truncates nothing when widening', () => {
    expect(coerce(7, { k: 'i32' }, { k: 'f64' })).toBe(7);
  });

  // Extra coverage beyond the brief.
  it('exact matches and structural equality', () => {
    const rec: DataType = { k: 'record', fields: [{ name: 'a', type: { k: 'array', of: { k: 'u32' } } }] };
    expect(typeEquals(rec, JSON.parse(JSON.stringify(rec)))).toBe(true);
    expect(isAssignable(rec, rec)).toBe('exact');
    expect(typeEquals({ k: 'enum', items: ['a', 'b'] }, { k: 'enum', items: ['a', 'c'] })).toBe(false);
    expect(isAssignable({ k: 'u32' }, { k: 'f64' })).toBe('coerce');
    expect(isAssignable({ k: 'i32' }, { k: 'u32' })).toBe(false);
    expect(isAssignable({ k: 'string' }, { k: 'path' })).toBe(false);
  });
  it('arrays need the same depth', () => {
    expect(isAssignable({ k: 'f64' }, { k: 'array', of: { k: 'f64' } })).toBe(false);
    expect(isAssignable({ k: 'array', of: { k: 'array', of: { k: 'f64' } } }, { k: 'array', of: { k: 'f64' } })).toBe(false);
  });
  it('records coerce field by field', () => {
    const from: DataType = { k: 'record', fields: [{ name: 'v', type: { k: 'i32' } }, { name: 's', type: { k: 'string' } }] };
    const to: DataType = { k: 'record', fields: [{ name: 'v', type: { k: 'f64' } }, { name: 's', type: { k: 'string' } }] };
    expect(isAssignable(from, to)).toBe('coerce');
    expect(coerce({ v: 3, s: 'x' }, from, to)).toEqual({ v: 3, s: 'x' });
    expect(isAssignable(from, { k: 'record', fields: [{ name: 'v', type: { k: 'f64' } }] })).toBe(false);
  });
  it('coerces nested arrays and refuses unassignable values', () => {
    expect(coerce([[1, 2], [3]], { k: 'array', of: { k: 'array', of: { k: 'i32' } } }, { k: 'array', of: { k: 'array', of: { k: 'f64' } } })).toEqual([[1, 2], [3]]);
    expect(() => coerce('x', { k: 'string' }, { k: 'f64' })).toThrow('Cannot convert text to number.');
  });
  it('defaults for every scalar kind', () => {
    expect(defaultValue({ k: 'f64' })).toBe(0);
    expect(defaultValue({ k: 'i32' })).toBe(0);
    expect(defaultValue({ k: 'u32' })).toBe(0);
    expect(defaultValue({ k: 'bool' })).toBe(false);
    expect(defaultValue({ k: 'string' })).toBe('');
    expect(defaultValue({ k: 'path' })).toBe('');
    expect(defaultValue({ k: 'time' })).toBe(0);
    expect(defaultValue({ k: 'enum', items: ['a'] })).toBe(0);
    expect(defaultValue({ k: 'session' })).toBe('');
    expect(defaultValue({ k: 'array', of: { k: 'f64' } })).toEqual([]);
    expect(defaultValue({ k: 'void' })).toBeUndefined();
  });
  it('labels every kind in our own words', () => {
    const cases: [DataType, string][] = [
      [{ k: 'f64' }, 'number'],
      [{ k: 'i32' }, 'integer'],
      [{ k: 'u32' }, 'unsigned integer'],
      [{ k: 'bool' }, 'true/false'],
      [{ k: 'string' }, 'text'],
      [{ k: 'path' }, 'path'],
      [{ k: 'time' }, 'time'],
      [{ k: 'record', fields: [{ name: 'a', type: { k: 'f64' } }, { name: 'b', type: { k: 'bool' } }] }, 'record {a, b}'],
      [{ k: 'enum', items: ['x'] }, 'choice'],
      [{ k: 'waveform' }, 'waveform'],
      [{ k: 'error' }, 'error'],
      [{ k: 'session' }, 'instrument session'],
      [{ k: 'array', of: { k: 'array', of: { k: 'string' } } }, 'list of list of text'],
    ];
    for (const [t, label] of cases) expect(typeLabel(t)).toBe(label);
  });
  it('wire classes', () => {
    expect(wireClass({ k: 'f64' })).toBe('number');
    expect(wireClass({ k: 'u32' })).toBe('number');
    expect(wireClass({ k: 'bool' })).toBe('bool');
    expect(wireClass({ k: 'string' })).toBe('string');
    expect(wireClass({ k: 'record', fields: [] })).toBe('record');
    expect(wireClass({ k: 'error' })).toBe('error');
    expect(wireClass({ k: 'session' })).toBe('session');
    expect(wireClass({ k: 'path' })).toBe('other');
    expect(wireClass({ k: 'waveform' })).toBe('other');
    expect(arrayDepth({ k: 'f64' })).toBe(0);
  });

  it('image type', () => {
    expect(isAssignable({ k: 'image' }, { k: 'image' })).toBe('exact');
    expect(isAssignable({ k: 'image' }, { k: 'f64' })).toBe(false);
    expect(isAssignable({ k: 'array', of: { k: 'image' } }, { k: 'array', of: { k: 'image' } })).toBe('exact');
    expect(typeLabel({ k: 'image' })).toBe('image');
    expect(wireClass({ k: 'image' })).toBe('other');
    expect(defaultValue({ k: 'image' })).toEqual({ w: 0, h: 0, channels: 1, data: new Uint8Array(0) });
    const img = { w: 1, h: 1, channels: 3, data: new Uint8Array(3) };
    expect(coerce(img, { k: 'image' }, { k: 'image' })).toBe(img);
  });
});

describe('datatype: wider number types', () => {
  const k = (n: string) => ({ k: n }) as DataType;
  it('widening order u8 < i16 < i32 < i64 < f64, u16 < i32, u32 < i64', () => {
    expect(isAssignable(k('u8'), k('i16'))).toBe('coerce');
    expect(isAssignable(k('i16'), k('i32'))).toBe('coerce');
    expect(isAssignable(k('i32'), k('i64'))).toBe('coerce');
    expect(isAssignable(k('i64'), k('f64'))).toBe('coerce');
    expect(isAssignable(k('u16'), k('i32'))).toBe('coerce');
    expect(isAssignable(k('u32'), k('i64'))).toBe('coerce');
    expect(isAssignable(k('u8'), k('f64'))).toBe('coerce');
  });
  it('narrowing is never assignable', () => {
    expect(isAssignable(k('i16'), k('u8'))).toBe(false);
    expect(isAssignable(k('i64'), k('i32'))).toBe(false);
    expect(isAssignable(k('f64'), k('i64'))).toBe(false);
    expect(isAssignable(k('u32'), k('i32'))).toBe(false);
    expect(isAssignable(k('i16'), k('u16'))).toBe(false);
    expect(isAssignable(k('c128'), k('f64'))).toBe(false);
  });
  it('any real number coerces to c128', () => {
    for (const n of ['u8', 'i16', 'u16', 'i32', 'u32', 'i64', 'f64']) expect(isAssignable(k(n), k('c128')), n).toBe('coerce');
    expect(coerce(2, k('f64'), k('c128'))).toEqual({ re: 2, im: 0 });
    expect(coerce(5n, k('i64'), k('c128'))).toEqual({ re: 5, im: 0 });
  });
  it('coerce to i64 gives a bigint and to f64 a number', () => {
    expect(coerce(7, k('i32'), k('i64'))).toBe(7n);
    expect(coerce(7n, k('i64'), k('f64'))).toBe(7);
    expect(coerce(200, k('u8'), k('i16'))).toBe(200);
    expect(coerce([1, 2], { k: 'array', of: k('u8') }, { k: 'array', of: k('i64') })).toEqual([1n, 2n]);
  });
  it('defaults, labels, classes, numeric scalar', () => {
    expect(defaultValue(k('u8'))).toBe(0);
    expect(defaultValue(k('i16'))).toBe(0);
    expect(defaultValue(k('i64'))).toBe(0n);
    expect(defaultValue(k('c128'))).toEqual({ re: 0, im: 0 });
    expect(typeLabel(k('c128'))).toBe('complex number');
    expect(typeLabel(k('i64'))).toBe('long integer');
    for (const n of ['u8', 'i16', 'u16', 'i64', 'c128']) {
      expect(wireClass(k(n))).toBe('number');
      expect(isNumericScalar(k(n))).toBe(true);
    }
  });
  it('numericJoin gives the smallest type both widen to', () => {
    expect(numericJoin(k('u8'), k('i16'))).toEqual(k('i16'));
    expect(numericJoin(k('u32'), k('i32'))).toEqual(k('i64'));
    expect(numericJoin(k('i64'), k('f64'))).toEqual(k('f64'));
    expect(numericJoin(k('i32'), k('c128'))).toEqual(k('c128'));
    expect(numericJoin(k('i32'), k('i32'))).toEqual(k('i32'));
  });
  it('the model schema accepts the new kinds', () => {
    for (const n of ['u8', 'i16', 'u16', 'i64', 'c128']) expect(dataTypeSchema.parse({ k: n })).toEqual({ k: n });
  });
  // Variants.
  describe('variant', () => {
    const V: DataType = { k: 'variant' };
    it('anything but nothing converts into a variant, never back', () => {
      expect(isAssignable(V, V)).toBe('exact');
      expect(isAssignable({ k: 'f64' }, V)).toBe('coerce');
      expect(isAssignable({ k: 'array', of: { k: 'string' } }, V)).toBe('coerce');
      expect(isAssignable({ k: 'void' }, V)).toBe(false);
      expect(isAssignable(V, { k: 'f64' })).toBe(false);
      expect(isAssignable({ k: 'array', of: { k: 'f64' } }, { k: 'array', of: V })).toBe('coerce');
    });
    it('coerce wraps the value with its type and no attributes', () => {
      expect(coerce(3, { k: 'i32' }, V)).toEqual({ type: { k: 'i32' }, value: 3, attrs: {} });
      expect(coerce([1], { k: 'array', of: { k: 'u32' } }, { k: 'array', of: V })).toEqual([{ type: { k: 'u32' }, value: 1, attrs: {} }]);
    });
    it('default, label and wire class', () => {
      expect(defaultValue(V)).toEqual({ type: { k: 'void' }, value: undefined, attrs: {} });
      expect(typeLabel(V)).toBe('variant');
      expect(typeLabel({ k: 'array', of: V })).toBe('list of variant');
      expect(wireClass(V)).toBe('other');
      expect(typeEquals(V, { k: 'variant' })).toBe(true);
      expect(typeEquals(V, { k: 'f64' })).toBe(false);
    });
  });
});

describe('datatype: references for queues, notifiers, semaphores and user events', () => {
  const F: DataType = { k: 'f64' };
  const q = (of: DataType): DataType => ({ k: 'queue', of });
  it('labels read as plain words', () => {
    expect(typeLabel(q(F))).toBe('queue of number');
    expect(typeLabel({ k: 'notifier', of: { k: 'string' } })).toBe('notifier of text');
    expect(typeLabel({ k: 'semaphore' })).toBe('semaphore');
    expect(typeLabel({ k: 'userEvent', of: { k: 'bool' } })).toBe('user event of true/false');
  });
  it('all four are reference wires', () => {
    for (const t of [q(F), { k: 'notifier', of: F }, { k: 'semaphore' }, { k: 'userEvent', of: F }] as DataType[]) {
      expect(wireClass(t)).toBe('session');
      expect(defaultValue(t)).toBe('');
    }
  });
  it('a reference only fits a reference of the same element type', () => {
    expect(isAssignable(q(F), q(F))).toBe('exact');
    expect(isAssignable(q({ k: 'i32' }), q(F))).toBe(false);
    expect(isAssignable(q(F), { k: 'notifier', of: F })).toBe(false);
    expect(typeEquals({ k: 'userEvent', of: F }, { k: 'userEvent', of: { k: 'bool' } })).toBe(false);
    expect(isAssignable({ k: 'semaphore' }, { k: 'semaphore' })).toBe('exact');
  });
  it('the model schema accepts them', () => {
    expect(dataTypeSchema.parse(q(F))).toEqual(q(F));
    expect(dataTypeSchema.parse({ k: 'semaphore' })).toEqual({ k: 'semaphore' });
    expect(dataTypeSchema.parse({ k: 'userEvent', of: F })).toEqual({ k: 'userEvent', of: F });
  });
});

describe('datatype: typedef references', () => {
  const r: DataType = { k: 'ref', path: 'types/Settings.lftype' };
  it('shows the type name', () => {
    expect(typeLabel(r)).toBe('Settings');
    expect(typeLabel({ k: 'array', of: r })).toBe('list of Settings');
  });
  it('two references to the same file are the same type', () => {
    expect(isAssignable(r, { k: 'ref', path: 'types/Settings.lftype' })).toBe('exact');
    expect(isAssignable(r, { k: 'ref', path: 'types/Other.lftype' })).toBe(false);
  });
  it('the model schema accepts it', () => {
    expect(dataTypeSchema.parse(r)).toEqual(r);
  });
});

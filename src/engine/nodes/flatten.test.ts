import { describe, expect, it } from 'vitest';
import type { DataType } from '../../shared/types/datatype';
import { doubleToQuad, flattenValue, quadToDouble, unflattenValue } from './flatten';
import { run } from './test-helpers';

const T = (k: string) => ({ k }) as DataType;
const hex = (b: Uint8Array | string) => (typeof b === 'string' ? [...b].map((c) => c.charCodeAt(0)) : [...b])
  .map((x) => x.toString(16).padStart(2, '0')).join('');

describe('flattened data layout (big-endian)', () => {
  it('numbers, true/false and choices', () => {
    expect(hex(flattenValue(T('i32'), 1))).toBe('00000001');
    expect(hex(flattenValue(T('i16'), -2))).toBe('fffe');
    expect(hex(flattenValue(T('u64'), 2n ** 64n - 1n))).toBe('ffffffffffffffff');
    expect(hex(flattenValue(T('f64'), 1))).toBe('3ff0000000000000');
    expect(hex(flattenValue(T('f32'), 1))).toBe('3f800000');
    expect(hex(flattenValue(T('c128'), { re: 1, im: -2 }))).toBe('3ff0000000000000c000000000000000');
    expect(hex(flattenValue(T('bool'), true))).toBe('01');
    expect(hex(flattenValue({ k: 'enum', items: ['a', 'b', 'c'] }, 2))).toBe('0002');
  });
  it('text and lists carry i32 sizes, one per dimension', () => {
    expect(hex(flattenValue(T('string'), 'abc'))).toBe('00000003616263');
    expect(hex(flattenValue(T('string'), 'abc', 'big', false))).toBe('616263');
    expect(hex(flattenValue({ k: 'array', of: T('i16') }, [1, 2]))).toBe('0000000200010002');
    expect(hex(flattenValue({ k: 'array', of: { k: 'array', of: T('u8') } }, [[1, 2, 3], [4, 5, 6]]))).toBe('00000002' + '00000003' + '010203040506');
    expect(hex(flattenValue({ k: 'array', of: T('string') }, ['a', '']))).toBe('00000002' + '0000000161' + '00000000');
    expect(() => flattenValue({ k: 'array', of: { k: 'array', of: T('u8') } }, [[1, 2], [3]])).toThrow(/rectangular/);
  });
  it('records field by field, errors as status, code and source', () => {
    const rec: DataType = { k: 'record', fields: [{ name: 'on', type: T('bool') }, { name: 'n', type: T('u16') }, { name: 's', type: T('string') }] };
    expect(hex(flattenValue(rec, { on: true, n: 513, s: 'A' }))).toBe('01' + '0201' + '0000000141');
    expect(hex(flattenValue(T('error'), { status: true, code: 7, source: 'x' }))).toBe('01' + '00000007' + '0000000178');
  });
  it('little-endian when asked', () => {
    expect(hex(flattenValue(T('i32'), 1, 'little'))).toBe('01000000');
    expect(hex(flattenValue({ k: 'array', of: T('u16') }, [1], 'little'))).toBe('01000000' + '0100');
  });
  it('time counts from 1904 and extended is an IEEE quad', () => {
    const at1904 = -2082844800 * 1000;
    expect(hex(flattenValue(T('time'), at1904))).toBe('0'.repeat(32));
    expect(hex(flattenValue(T('time'), 0)).slice(0, 16)).toBe((2082844800).toString(16).padStart(16, '0'));
    expect(hex(flattenValue(T('time'), 1500)).slice(16, 24)).toBe('80000000');
    expect(hex(doubleToQuad(1))).toBe('3fff' + '0'.repeat(28));
    expect(hex(doubleToQuad(-2))).toBe('c000' + '0'.repeat(28));
    for (const v of [1, -2.5, Math.PI, 1e-310, 1e300, Infinity, 0]) expect(quadToDouble(doubleToQuad(v))).toBe(v);
    expect(quadToDouble(doubleToQuad(NaN))).toBeNaN();
  });
  it('unflatten reads back every kind it writes', () => {
    const t: DataType = { k: 'record', fields: [
      { name: 'a', type: T('i8') }, { name: 'b', type: T('u64') }, { name: 'c', type: T('ext') }, { name: 'd', type: T('c64') },
      { name: 'e', type: { k: 'array', of: { k: 'array', of: T('f64') } } }, { name: 'f', type: T('string') },
      { name: 'g', type: T('time') }, { name: 'h', type: { k: 'array', of: T('string') } }] };
    const v = { a: -5, b: 2n ** 63n + 1n, c: Math.PI, d: { re: 0.5, im: -1 }, e: [[1, 2], [3, 4], [5, 6]], f: 'héllo €', g: 1700000000250, h: ['x', 'yz'] };
    for (const endian of ['big', 'little'] as const) {
      const { value, rest } = unflattenValue(t, flattenValue(t, v, endian), endian);
      expect(value).toEqual(v);
      expect(rest.length).toBe(0);
    }
  });
});

describe('flatten nodes', () => {
  it('Flatten To String uses the wired type and gives a byte string', () => {
    expect(hex(run('data.flatten', { value: 300 }, { __in: { k: 'u16' } }).data)).toBe('012c');
    expect(hex(run('data.flatten', { value: [1.5] }, { __in: { k: 'array', of: { k: 'f32' } } }).data)).toBe('00000001' + '3fc00000');
    expect(hex(run('data.flatten', { value: 'hi' }, { prependSizes: false }).data)).toBe('6869');
  });
  it('Unflatten From String round trips and reports short data on error out', () => {
    const t: DataType = { k: 'array', of: { k: 'i32' } };
    const data = run('data.flatten', { value: [7, -8] }, { __in: t }).data as string;
    expect(run('data.unflatten', { data: data + 'zz' }, { type: t })).toEqual({ value: [7, -8], rest: 'zz', errOut: { status: false, code: 0, source: '' } });
    const short = run('data.unflatten', { data: '\x00\x00\x00\x05\x00' }, { type: t });
    expect(short).toMatchObject({ value: [], errOut: { status: true, code: 5702 } });
    expect(short.errOut.source).toMatch(/does not fit/);
    const huge = run('data.unflatten', { data: '\x7f\xff\xff\xff' }, { type: t });
    expect(huge.errOut.status).toBe(true);
  });
  it('Type Cast reinterprets bytes big-endian', () => {
    expect(run('data.typeCast', { x: 1 }, { __in: { k: 'f32' }, type: { k: 'u32' } })).toEqual({ value: 1065353216 });
    expect(run('data.typeCast', { x: '\x00\x00\x00\x2a' }, { __in: { k: 'string' }, type: { k: 'i32' } })).toEqual({ value: 42 });
    expect(run('data.typeCast', { x: [0x3f800000, 0x40000000] }, { __in: { k: 'array', of: { k: 'u32' } }, type: { k: 'array', of: { k: 'f32' } } }))
      .toEqual({ value: [1, 2] });
    expect(hex(run('data.typeCast', { x: 0x41424344 }, { __in: { k: 'u32' }, type: { k: 'string' } }).value)).toBe('41424344');
    expect(run('data.typeCast', { x: '\x00\x01\x00\x02\x00' }, { __in: { k: 'string' }, type: { k: 'array', of: { k: 'u16' } } })).toEqual({ value: [1, 2] });
    expect(() => run('data.typeCast', { x: '\x00\x01' }, { __in: { k: 'string' }, type: { k: 'i32' } })).toThrow(/needs 4 bytes/);
    expect(() => run('data.typeCast', { x: 1 }, { type: { k: 'waveform' } })).toThrow(/not waveform/);
  });
});

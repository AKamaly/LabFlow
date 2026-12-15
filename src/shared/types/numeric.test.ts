import { describe, expect, it } from 'vitest';
import { dataTypeSchema } from '../model/schema';
import { coerce, defaultValue, isAssignable, isNumericScalar, numericJoin, typeLabel, wireClass, type DataType } from './datatype';
import { conformNumber, convertNumber, intRange, NUMERIC_REPRESENTATIONS, saturateInt, wrapInt } from './numeric';
import { valueMatches } from './variant';

const T = (k: string) => ({ k }) as DataType;

describe('numeric representations', () => {
  it('every representation is a numeric scalar with a schema, a label and a default', () => {
    for (const k of NUMERIC_REPRESENTATIONS) {
      expect(isNumericScalar(T(k)), k).toBe(true);
      expect(dataTypeSchema.safeParse({ k }).success, k).toBe(true);
      expect(wireClass(T(k))).toBe('number');
      expect(typeLabel(T(k))).not.toBe('');
      expect(valueMatches(defaultValue(T(k)), T(k)), k).toBe(true);
    }
    expect(defaultValue(T('u64'))).toBe(0n);
    expect(defaultValue(T('c64'))).toEqual({ re: 0, im: 0 });
  });
  it('ranges', () => {
    expect(intRange('i8')).toEqual([-128n, 127n]);
    expect(intRange('u64')).toEqual([0n, 2n ** 64n - 1n]);
  });
  it('integers wrap like LabVIEW integer narrowing', () => {
    expect(wrapInt('i8', 200)).toBe(-56);
    expect(wrapInt('i8', -129)).toBe(127);
    expect(wrapInt('u64', -1n)).toBe(2n ** 64n - 1n);
    expect(wrapInt('u64', 2n ** 64n + 3n)).toBe(3n);
  });
  it('floats saturate into integer kinds, halves to even, NaN gives 0', () => {
    expect(saturateInt('u8', 300.7)).toBe(255);
    expect(saturateInt('u8', -4)).toBe(0);
    expect(saturateInt('i8', 127.5)).toBe(127);
    expect(saturateInt('i8', 2.5)).toBe(2);
    expect(saturateInt('i8', -2.5)).toBe(-2);
    expect(saturateInt('i32', Infinity)).toBe(2147483647);
    expect(saturateInt('i64', -Infinity)).toBe(-(2n ** 63n));
    expect(saturateInt('u64', 1e30)).toBe(2n ** 64n - 1n);
    expect(saturateInt('u64', 2 ** 64)).toBe(2n ** 64n - 1n);
    expect(saturateInt('i64', 2 ** 63)).toBe(2n ** 63n - 1n);
    expect(saturateInt('u64', 2 ** 60)).toBe(2n ** 60n);
    expect(saturateInt('u16', NaN)).toBe(0);
  });
  it('convertNumber picks wrap or saturate from the source kind', () => {
    expect(convertNumber(300, 'u8', 'i32')).toBe(44);
    expect(convertNumber(300, 'u8', 'f64')).toBe(255);
    expect(convertNumber(300, 'u8', 'f32')).toBe(255);
    expect(convertNumber(-1n, 'u64', 'i64')).toBe(2n ** 64n - 1n);
    expect(convertNumber(0.1, 'f32')).toBe(Math.fround(0.1));
    expect(convertNumber(0.1, 'f32')).not.toBe(0.1);
    expect(convertNumber(2, 'c64')).toEqual({ re: 2, im: 0 });
    expect(convertNumber({ re: 0.1, im: 1 }, 'c64')).toEqual({ re: Math.fround(0.1), im: 1 });
    expect(() => convertNumber({ re: 1, im: 1 }, 'f64')).toThrow(/complex/);
  });
  it('conformNumber reads 64-bit text exactly', () => {
    expect(conformNumber('u64', '18446744073709551615')).toBe(2n ** 64n - 1n);
    expect(conformNumber('u64', '18446744073709551616')).toBe(2n ** 64n - 1n);
    expect(conformNumber('i64', '-9007199254740993')).toBe(-9007199254740993n);
    expect(conformNumber('i8', '1000')).toBe(127);
    expect(conformNumber('f32', '0.1')).toBe(Math.fround(0.1));
    expect(conformNumber('i32', 'abc')).toBeUndefined();
  });
  it('coercion: small integers widen into every bigger kind, u64 and i64 into floats only', () => {
    expect(isAssignable(T('i8'), T('i16'))).toBe('coerce');
    expect(isAssignable(T('i8'), T('u8'))).toBe(false);
    expect(isAssignable(T('u8'), T('u64'))).toBe('coerce');
    expect(isAssignable(T('u64'), T('i64'))).toBe(false);
    expect(isAssignable(T('i64'), T('u64'))).toBe(false);
    expect(isAssignable(T('u64'), T('f64'))).toBe('coerce');
    expect(isAssignable(T('f32'), T('f64'))).toBe('coerce');
    expect(isAssignable(T('f64'), T('f32'))).toBe(false);
    expect(isAssignable(T('f64'), T('ext'))).toBe('coerce');
    expect(isAssignable(T('ext'), T('f64'))).toBe('coerce');
    expect(isAssignable(T('c64'), T('c128'))).toBe('coerce');
    expect(isAssignable(T('c128'), T('c64'))).toBe(false);
    expect(isAssignable(T('f32'), T('c64'))).toBe('coerce');
  });
  it('joins pick the smallest kind that loses nothing', () => {
    expect(numericJoin(T('i8'), T('u8'))).toEqual(T('i16'));
    expect(numericJoin(T('u32'), T('i32'))).toEqual(T('i64'));
    expect(numericJoin(T('u32'), T('u64'))).toEqual(T('u64'));
    expect(numericJoin(T('u64'), T('i64'))).toEqual(T('f64'));
    expect(numericJoin(T('i16'), T('f32'))).toEqual(T('f32'));
    expect(numericJoin(T('i32'), T('f32'))).toEqual(T('f64'));
    expect(numericJoin(T('f64'), T('ext'))).toEqual(T('ext'));
    expect(numericJoin(T('f32'), T('c64'))).toEqual(T('c64'));
    expect(numericJoin(T('f64'), T('c64'))).toEqual(T('c128'));
    // the existing kinds keep their joins
    expect(numericJoin(T('u8'), T('u16'))).toEqual(T('u16'));
    expect(numericJoin(T('i32'), T('f64'))).toEqual(T('f64'));
    expect(numericJoin(T('i64'), T('c128'))).toEqual(T('c128'));
  });
  it('coerce converts values to the target shape without losing 64-bit digits', () => {
    expect(coerce(255, T('u8'), T('u64'))).toBe(255n);
    expect(coerce(0.1, T('f32'), T('f64'))).toBe(0.1);
    expect(coerce(3, T('i16'), T('f32'))).toBe(3);
    expect(coerce({ re: 1, im: 2 }, T('c64'), T('c128'))).toEqual({ re: 1, im: 2 });
    expect(coerce(1.5, T('f32'), T('c64'))).toEqual({ re: 1.5, im: 0 });
  });
  it('valueMatches checks the representation', () => {
    expect(valueMatches(2n ** 64n - 1n, T('u64'))).toBe(true);
    expect(valueMatches(-1n, T('u64'))).toBe(false);
    expect(valueMatches(2n ** 63n, T('i64'))).toBe(false);
    expect(valueMatches(0.1, T('f32'))).toBe(false);
    expect(valueMatches(Math.fround(0.1), T('f32'))).toBe(true);
    expect(valueMatches(-128, T('i8'))).toBe(true);
    expect(valueMatches(128, T('i8'))).toBe(false);
  });
});

describe('numeric text', () => {
  it('parses each kind and refuses what does not fit', async () => {
    const { parseNumericText, numericText } = await import('./numeric');
    expect(parseNumericText('u64', '18446744073709551615')).toBe(2n ** 64n - 1n);
    expect(() => parseNumericText('u64', '-1')).toThrow('outside the range of u64');
    expect(() => parseNumericText('i8', '128')).toThrow('-128 to 127');
    expect(() => parseNumericText('i32', '1.5')).toThrow('not a whole number');
    expect(parseNumericText('i16', '1e3')).toBe(1000);
    expect(parseNumericText('f32', '0.1')).toBe(Math.fround(0.1));
    expect(parseNumericText('c128', '1.5+2i')).toEqual({ re: 1.5, im: 2 });
    expect(parseNumericText('c128', '1.5 - i')).toEqual({ re: 1.5, im: -1 });
    expect(parseNumericText('c128', '-2i')).toEqual({ re: 0, im: -2 });
    expect(parseNumericText('c64', '3, 4')).toEqual({ re: 3, im: 4 });
    expect(parseNumericText('c128', '{"re":1,"im":2}')).toEqual({ re: 1, im: 2 });
    expect(parseNumericText('c128', '7')).toEqual({ re: 7, im: 0 });
    expect(() => parseNumericText('c128', 'x')).toThrow('not a complex number');
    expect(numericText(2n ** 64n - 1n)).toBe('18446744073709551615');
    expect(numericText({ re: 1, im: -2 })).toBe('1 - 2i');
    expect(parseNumericText('c128', numericText({ re: 1, im: -2 }))).toEqual({ re: 1, im: -2 });
  });
});

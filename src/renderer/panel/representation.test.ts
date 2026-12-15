import { describe, expect, it } from 'vitest';
import { formatNumeric, readNumeric, stepNumeric } from './representation';

describe('numeric control representations', () => {
  it('shows a u64 in full and a complex number in two parts', () => {
    expect(formatNumeric('%d', 2n ** 64n - 1n)).toBe('18446744073709551615');
    expect(formatNumeric('%X', -1n)).toBe('FFFFFFFFFFFFFFFF');
    expect(formatNumeric('%05d', -42n)).toBe('-0042');
    expect(formatNumeric('%.3f', 5n)).toBe('5.000');
    expect(formatNumeric('%.1f', { re: 1, im: -2 })).toBe('1.0 - 2.0i');
    expect(formatNumeric('%.2f', 0.5)).toBe('0.50');
  });
  it('reads typed text into the kind: exact 64-bit, saturating small integers, float32 singles', () => {
    expect(readNumeric('u64', '18446744073709551615', undefined, undefined)).toBe(2n ** 64n - 1n);
    expect(readNumeric('i8', '300', undefined, undefined)).toBe(127);
    expect(readNumeric('i32', '2.5', undefined, undefined)).toBe(2);
    expect(readNumeric('u8', '50', 0, 10)).toBe(10);
    expect(readNumeric('i64', '100', 0, 10)).toBe(10n);
    expect(readNumeric('f32', '0.1', undefined, undefined)).toBe(Math.fround(0.1));
    expect(readNumeric('c128', '1+2i', undefined, undefined)).toEqual({ re: 1, im: 2 });
    expect(readNumeric(null, '1.25', undefined, undefined)).toBe(1.25);
    expect(readNumeric('u16', 'abc', undefined, undefined)).toBeUndefined();
  });
  it('steps stay in range and exact', () => {
    expect(stepNumeric('u64', 2n ** 64n - 1n, 1, undefined, undefined)).toBe(2n ** 64n - 1n);
    expect(stepNumeric('i64', 2n ** 60n, 1, undefined, undefined)).toBe(2n ** 60n + 1n);
    expect(stepNumeric('u8', 255, 1, undefined, undefined)).toBe(255);
    expect(stepNumeric('i8', -128, -1, undefined, undefined)).toBe(-128);
    expect(stepNumeric(null, 1.5, 1, undefined, 2)).toBe(2);
  });
});

import { describe, expect, it } from 'vitest';
import { clamp, formatPrintf, parseNumber } from './format';

describe('formatPrintf', () => {
  it('formats fixed, integer, exponent and padded values', () => {
    expect(formatPrintf('%.3f', 1.23456)).toBe('1.235');
    expect(formatPrintf('%d', 7.9)).toBe('7');
    expect(formatPrintf('%.2e', 12345)).toBe('1.23e+04');
    expect(formatPrintf('%05d', 42)).toBe('00042');
    expect(formatPrintf('%6.1f V', 3.14159)).toBe('   3.1 V');
    expect(formatPrintf('%g', 0.5)).toBe('0.5');
  });
  it('shows non-finite values plainly', () => {
    expect(formatPrintf('%.3f', Infinity)).toBe('Inf');
    expect(formatPrintf('%.3f', NaN)).toBe('NaN');
  });
});

describe('parseNumber and clamp', () => {
  it('parses numbers and rejects junk', () => {
    expect(parseNumber(' 1.5e3 ')).toBe(1500);
    expect(parseNumber('abc')).toBeUndefined();
    expect(parseNumber('')).toBeUndefined();
  });
  it('clamps to min and max when present', () => {
    expect(clamp(12, 0, 10)).toBe(10);
    expect(clamp(-1, 0, undefined)).toBe(0);
    expect(clamp(5, undefined, undefined)).toBe(5);
  });
});

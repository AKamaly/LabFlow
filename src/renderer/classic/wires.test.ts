import { describe, expect, it } from 'vitest';
import { numericOf } from '../diagram/to-flow';
import { defaultWireStyle } from '../diagram/wire-style';
import { classicWireStyle } from './wires';

describe('Classic wire style', () => {
  it('draws integers and floating point numbers in two shades', () => {
    expect(classicWireStyle({ wireClass: 'number', depth: 0, ...numericOf({ k: 'f64' }) }).stroke).toBe('var(--wire-number)');
    expect(classicWireStyle({ wireClass: 'number', depth: 0, ...numericOf({ k: 'i32' }) }).stroke).toBe('var(--wire-integer)');
    expect(classicWireStyle({ wireClass: 'number', depth: 1, ...numericOf({ k: 'array', of: { k: 'u8' } }) }).stroke).toBe('var(--wire-integer)');
    expect(classicWireStyle({ wireClass: 'bool', depth: 0 }).stroke).toBe('var(--wire-bool)');
    expect(classicWireStyle({ wireClass: 'string', depth: 0 }).stroke).toBe('var(--wire-string)');
  });

  it('thin scalars, thicker lists by dimension, thick records, thickest errors', () => {
    const w = (wireClass: 'number' | 'record' | 'error', depth = 0) => classicWireStyle({ wireClass, depth }).width;
    expect(w('number')).toBe(1.5);
    expect(w('number', 1)).toBe(3);
    expect(w('number', 2)).toBe(4.5);
    expect(w('record')).toBe(3);
    expect(w('error')).toBeGreaterThan(w('record'));
  });

  it('leaves the LabFlow style as it was', () => {
    expect(defaultWireStyle({ wireClass: 'number', depth: 0, numeric: 'int' })).toEqual({ stroke: 'var(--wire-number)', width: 2 });
  });
});

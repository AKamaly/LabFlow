import { describe, expect, it } from 'vitest';
import { run } from './test-helpers';

describe('bit nodes', () => {
  it('and, or, xor, not on 32-bit signed by default', () => {
    expect(run('bit.and', { a: 0b1100, b: 0b1010 })).toEqual({ value: 0b1000 });
    expect(run('bit.or', { a: 0b1100, b: 0b1010 })).toEqual({ value: 0b1110 });
    expect(run('bit.xor', { a: 0b1100, b: 0b1010 })).toEqual({ value: 0b0110 });
    expect(run('bit.not', { x: 0 })).toEqual({ value: -1 });
    expect(run('bit.and', { a: -1, b: 0xff })).toEqual({ value: 255 });
  });
  it('unsigned 8-bit', () => {
    expect(run('bit.not', { x: 0x0f }, { bits: 8, signed: false })).toEqual({ value: 0xf0 });
    expect(run('bit.shl', { x: 0x81, n: 1 }, { bits: 8, signed: false })).toEqual({ value: 0x02 });
    expect(run('bit.and', { a: 300, b: 255 }, { bits: 8, signed: false })).toEqual({ value: 44 });
  });
  it('shr is arithmetic when signed and logical when unsigned', () => {
    expect(run('bit.shr', { x: -8, n: 1 })).toEqual({ value: -4 });
    expect(run('bit.shr', { x: 0xf0, n: 4 }, { bits: 8, signed: false })).toEqual({ value: 0x0f });
    expect(run('bit.shr', { x: -1, n: 40 })).toEqual({ value: -1 });
    expect(run('bit.shr', { x: 5, n: 40 })).toEqual({ value: 0 });
    expect(run('bit.shl', { x: 1, n: 40 })).toEqual({ value: 0 });
  });
  it('rotl and rotr wrap around the width', () => {
    expect(run('bit.rotl', { x: 0x81, n: 1 }, { bits: 8, signed: false })).toEqual({ value: 0x03 });
    expect(run('bit.rotr', { x: 0x81, n: 1 }, { bits: 8, signed: false })).toEqual({ value: 0xc0 });
    expect(run('bit.rotl', { x: 0x81, n: 9 }, { bits: 8, signed: false })).toEqual({ value: 0x03 });
    expect(run('bit.rotl', { x: 1, n: 31 })).toEqual({ value: -(2 ** 31) });
  });
  it('test, set, clear', () => {
    expect(run('bit.test', { x: 0b100, bit: 2 })).toEqual({ value: true });
    expect(run('bit.test', { x: 0b100, bit: 1 })).toEqual({ value: false });
    expect(run('bit.set', { x: 0, bit: 3 })).toEqual({ value: 8 });
    expect(run('bit.set', { x: 0, bit: 31 })).toEqual({ value: -(2 ** 31) });
    expect(run('bit.clear', { x: 0b1111, bit: 0 })).toEqual({ value: 0b1110 });
    expect(() => run('bit.test', { x: 1, bit: 32 })).toThrow(/outside 0 to 31/);
    expect(() => run('bit.set', { x: 1, bit: -1 })).toThrow(/outside 0 to 31/);
  });
  it('64-bit uses bigint', () => {
    expect(run('bit.shl', { x: 1n, n: 62 }, { bits: 64 })).toEqual({ value: 2n ** 62n });
    expect(run('bit.not', { x: 0n }, { bits: 64 })).toEqual({ value: -1n });
    expect(run('bit.not', { x: 0n }, { bits: 64, signed: false })).toEqual({ value: 2n ** 64n - 1n });
    expect(run('bit.test', { x: 2n ** 63n, bit: 63 }, { bits: 64, signed: false })).toEqual({ value: true });
  });
  it('lists broadcast and a fractional input is an error', () => {
    expect(run('bit.and', { a: [1, 3, 7], b: 2 })).toEqual({ value: [0, 2, 2] });
    expect(() => run('bit.and', { a: 1.5, b: 1 })).toThrow(/whole numbers/);
    expect(() => run('bit.shl', { x: 1, n: -1 })).toThrow(/negative/);
  });
  it('rejects a bad width', () => {
    expect(() => run('bit.not', { x: 1 }, { bits: 12 })).toThrow(/bad config/);
  });
});

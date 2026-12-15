import { describe, expect, it } from 'vitest';
import { run } from './test-helpers';

describe('conversion nodes', () => {
  it('u8 300 wraps to 44', () => {
    expect(run('conv.toU8', { x: 300 })).toEqual({ value: 44 });
    expect(run('conv.toU8', { x: -1 })).toEqual({ value: 255 });
  });
  it('other integer kinds wrap', () => {
    expect(run('conv.toI16', { x: 40000 })).toEqual({ value: -25536 });
    expect(run('conv.toU16', { x: 65537 })).toEqual({ value: 1 });
    expect(run('conv.toI32', { x: 2 ** 31 })).toEqual({ value: -(2 ** 31) });
    expect(run('conv.toU32', { x: -1 })).toEqual({ value: 4294967295 });
    expect(run('conv.toI64', { x: 5 })).toEqual({ value: 5n });
    expect(run('conv.toI64', { x: 2 ** 63 })).toEqual({ value: -(2n ** 63n) });
  });
  it('floats round to nearest, halves to even, before wrapping', () => {
    expect(run('conv.toI32', { x: 2.5 })).toEqual({ value: 2 });
    expect(run('conv.toI32', { x: 3.5 })).toEqual({ value: 4 });
    expect(run('conv.toI32', { x: -2.6 })).toEqual({ value: -3 });
  });
  it('not-a-number and infinity convert to 0', () => {
    expect(run('conv.toI32', { x: NaN })).toEqual({ value: 0 });
    expect(run('conv.toU8', { x: Infinity })).toEqual({ value: 0 });
  });
  it('bigint input narrows by wrapping and to f64 loses nothing it can keep', () => {
    expect(run('conv.toU8', { x: 2n ** 60n + 7n })).toEqual({ value: 7 });
    expect(run('conv.toF64', { x: 2n ** 40n })).toEqual({ value: 2 ** 40 });
    expect(run('conv.toI32', { x: [300, 1] })).toEqual({ value: [300, 1] });
    expect(run('conv.toU8', { x: [300, 1] })).toEqual({ value: [44, 1] });
  });
  it('a complex input is an error', () => {
    expect(() => run('conv.toI32', { x: { re: 1, im: 0 } })).toThrow(/real number/);
  });
  it('toBool', () => {
    expect(run('conv.toBool', { x: 0 })).toEqual({ value: false });
    expect(run('conv.toBool', { x: 2 })).toEqual({ value: true });
    expect(run('conv.toBool', { x: 0n })).toEqual({ value: false });
    expect(run('conv.toBool', { x: NaN })).toEqual({ value: false });
    expect(run('conv.toBool', { x: 'TRUE' })).toEqual({ value: true });
    expect(run('conv.toBool', { x: 'off' })).toEqual({ value: false });
    expect(run('conv.toBool', { x: true })).toEqual({ value: true });
  });
  it('bytes and text use UTF-8', () => {
    expect(run('conv.textToBytes', { text: 'Aé' })).toEqual({ bytes: [65, 195, 169] });
    expect(run('conv.bytesToText', { bytes: [65, 195, 169] })).toEqual({ text: 'Aé' });
    expect(run('conv.bytesToText', { bytes: [] })).toEqual({ text: '' });
    expect(run('conv.bytesToText', { bytes: [321] })).toEqual({ text: 'A' });
  });
  it('numToHex, with width and negative numbers', () => {
    expect(run('conv.numToHex', { x: 255 })).toEqual({ text: 'FF' });
    expect(run('conv.numToHex', { x: 255 }, { digits: 4 })).toEqual({ text: '00FF' });
    expect(run('conv.numToHex', { x: 255 }, { upper: false })).toEqual({ text: 'ff' });
    expect(run('conv.numToHex', { x: -1 }, { bits: 16 })).toEqual({ text: 'FFFF' });
    expect(run('conv.numToHex', { x: 2n ** 63n }, { bits: 64 })).toEqual({ text: '8000000000000000' });
    expect(() => run('conv.numToHex', { x: 1.5 })).toThrow(/whole number/);
  });
  it('hexToNum', () => {
    expect(run('conv.hexToNum', { text: 'ff' })).toEqual({ value: 255, ok: true });
    expect(run('conv.hexToNum', { text: ' 0xFF ' })).toEqual({ value: 255, ok: true });
    expect(run('conv.hexToNum', { text: 'xyz' })).toEqual({ value: 0, ok: false });
    expect(run('conv.hexToNum', { text: '' })).toEqual({ value: 0, ok: false });
    expect(run('conv.hexToNum', { text: 'FFFFFFFFFFFFFFFF' }, { as: 'i64' })).toEqual({ value: -1n, ok: true });
    expect(run('conv.hexToNum', { text: 'FFFFFFFF' }, { as: 'u32' })).toEqual({ value: 4294967295, ok: true });
    expect(run('conv.hexToNum', { text: '1FFFFFFFFFFFFFF' })).toEqual({ value: 0, ok: false });
  });
  it('numToBinary', () => {
    expect(run('conv.numToBinary', { x: 5 })).toEqual({ text: '101' });
    expect(run('conv.numToBinary', { x: 5 }, { digits: 8 })).toEqual({ text: '00000101' });
    expect(run('conv.numToBinary', { x: -1 }, { bits: 8 })).toEqual({ text: '11111111' });
    expect(run('conv.numToBinary', { x: 0 })).toEqual({ text: '0' });
  });
  it('engineering(0.0033) is "3.3 m"', () => {
    expect(run('conv.engineering', { x: 0.0033 })).toEqual({ text: '3.3 m' });
    expect(run('conv.engineering', { x: 0.0033 }, { unit: 'V' })).toEqual({ text: '3.3 mV' });
    expect(run('conv.engineering', { x: 4700 })).toEqual({ text: '4.7 k' });
    expect(run('conv.engineering', { x: 5 })).toEqual({ text: '5' });
    expect(run('conv.engineering', { x: 5 }, { unit: 'A' })).toEqual({ text: '5 A' });
    expect(run('conv.engineering', { x: 999.99 })).toEqual({ text: '1 k' });
    expect(run('conv.engineering', { x: -2.2e-6 })).toEqual({ text: '-2.2 µ' });
    expect(run('conv.engineering', { x: 0 })).toEqual({ text: '0' });
    expect(run('conv.engineering', { x: 12345678 }, { digits: 5 })).toEqual({ text: '12.346 M' });
    expect(run('conv.engineering', { x: 0.0033 }, { trim: false })).toEqual({ text: '3.30 m' });
    expect(run('conv.engineering', { x: NaN })).toEqual({ text: 'NaN' });
    expect(run('conv.engineering', { x: -Infinity })).toEqual({ text: '-Infinity' });
    expect(run('conv.engineering', { x: 1e30 })).toEqual({ text: '1e+30' });
  });
});

describe('new representations and LabVIEW conversion rules', () => {
  it('To Signed Byte and To Unsigned Long Integer wrap whole numbers', () => {
    expect(run('conv.toI8', { x: 200 })).toEqual({ value: -56 });
    expect(run('conv.toU64', { x: -1n })).toEqual({ value: 2n ** 64n - 1n });
    expect(run('conv.toU64', { x: 5 })).toEqual({ value: 5n });
  });
  it('a floating point source saturates, an integer source wraps', () => {
    expect(run('conv.toU8', { x: 300 }, { __from: 'f64' })).toEqual({ value: 255 });
    expect(run('conv.toU8', { x: 300 }, { __from: 'i32' })).toEqual({ value: 44 });
    expect(run('conv.toU8', { x: -3 }, { __from: 'f64' })).toEqual({ value: 0 });
    expect(run('conv.toI8', { x: [1e9, -1e9, 2.5] }, { __from: 'f64' })).toEqual({ value: [127, -128, 2] });
    expect(run('conv.toI32', { x: Infinity }, { __from: 'f64' })).toEqual({ value: 2147483647 });
    expect(run('conv.toU64', { x: 1e30 }, { __from: 'f64' })).toEqual({ value: 2n ** 64n - 1n });
    expect(run('conv.toI64', { x: NaN }, { __from: 'f64' })).toEqual({ value: 0n });
    // a fraction without a known source is treated as a float
    expect(run('conv.toU8', { x: 300.5 })).toEqual({ value: 255 });
  });
  it('u64 to i64 keeps every bit (wraps), never through a float', () => {
    expect(run('conv.toI64', { x: 2n ** 64n - 1n }, { __from: 'u64' })).toEqual({ value: -1n });
    expect(run('conv.toU64', { x: 2n ** 63n + 1n }, { __from: 'u64' })).toEqual({ value: 2n ** 63n + 1n });
  });
  it('To Single rounds to float32, To Extended keeps the double, complex conversions', () => {
    expect(run('conv.toF32', { x: 0.1 })).toEqual({ value: Math.fround(0.1) });
    expect(run('conv.toF32', { x: [1, 2n ** 40n] })).toEqual({ value: [1, 2 ** 40] });
    expect(run('conv.toExt', { x: 0.1 })).toEqual({ value: 0.1 });
    expect(run('conv.toC64', { x: 0.1 })).toEqual({ value: { re: Math.fround(0.1), im: 0 } });
    expect(run('conv.toC128', { x: { re: 1, im: 2 } })).toEqual({ value: { re: 1, im: 2 } });
    expect(() => run('conv.toF32', { x: { re: 1, im: 1 } })).toThrow(/real number/);
  });
});

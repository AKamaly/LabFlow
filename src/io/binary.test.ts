import { describe, expect, it } from 'vitest';
import { decodeBinary } from './binary';

describe('decodeBinary', () => {
  const bytes = Uint8Array.from([0x01, 0x02, 0xff, 0xfe, 0x3f, 0x80, 0x00, 0x00]);
  it('decodes every element type in both byte orders', () => {
    expect(decodeBinary(bytes, 'u8')).toEqual([1, 2, 255, 254, 63, 128, 0, 0]);
    expect(decodeBinary(bytes, 'i8')).toEqual([1, 2, -1, -2, 63, -128, 0, 0]);
    expect(decodeBinary(bytes, 'u16')).toEqual([0x0102, 0xfffe, 0x3f80, 0]);
    expect(decodeBinary(bytes, 'u16', 'little')).toEqual([0x0201, 0xfeff, 0x803f, 0]);
    expect(decodeBinary(bytes, 'i16')).toEqual([0x0102, -2, 0x3f80, 0]);
    expect(decodeBinary(bytes, 'i32')).toEqual([0x0102fffe, 0x3f800000]);
    expect(decodeBinary(bytes.subarray(4), 'f32')).toEqual([1]);
    expect(decodeBinary(Uint8Array.from([0, 0, 0x80, 0x3f]), 'f32', 'little')).toEqual([1]);
    const f64 = new Uint8Array(8);
    new DataView(f64.buffer).setFloat64(0, -2.5, true);
    expect(decodeBinary(f64, 'f64', 'little')).toEqual([-2.5]);
  });

  it('works on a view into a bigger buffer', () => {
    expect(decodeBinary(bytes.subarray(2, 4), 'i16')).toEqual([-2]);
  });

  it('refuses a length that is not a whole number of elements', () => {
    expect(() => decodeBinary(bytes.subarray(0, 3), 'u16')).toThrow('3 bytes is not a whole number of u16 elements (2 bytes each).');
  });
});

import { describe, expect, it } from 'vitest';
import { Reader, concatBytes, encodeBool, encodeI32, encodeOpaque, encodeString, encodeU32 } from './xdr';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('XDR encoders', () => {
  it('encodeU32 is 4 bytes big endian', () => {
    expect(hex(encodeU32(0x0607af))).toBe('000607af');
    expect(hex(encodeU32(0xffffffff))).toBe('ffffffff');
    expect(() => encodeU32(-1)).toThrow();
    expect(() => encodeU32(2 ** 32)).toThrow();
  });
  it('encodeI32 is two complement', () => {
    expect(hex(encodeI32(-1))).toBe('ffffffff');
    expect(hex(encodeI32(5))).toBe('00000005');
  });
  it('encodeBool is a 0 or 1 word', () => {
    expect(hex(encodeBool(true))).toBe('00000001');
    expect(hex(encodeBool(false))).toBe('00000000');
  });
  it('encodeOpaque pads to 4 bytes', () => {
    expect(hex(encodeOpaque(new Uint8Array([1, 2, 3, 4, 5])))).toBe('00000005' + '0102030405' + '000000');
    expect(hex(encodeOpaque(new Uint8Array([1, 2, 3, 4])))).toBe('00000004' + '01020304');
    expect(hex(encodeOpaque(new Uint8Array([])))).toBe('00000000');
  });
  it('encodeString writes length, bytes and padding', () => {
    expect(hex(encodeString('inst0'))).toBe('00000005' + '696e737430' + '000000');
  });
  it('concatBytes joins parts', () => {
    expect(hex(concatBytes([encodeU32(1), encodeU32(2)]))).toBe('0000000100000002');
  });
});

describe('XDR Reader', () => {
  it('round-trips every type', () => {
    const buf = concatBytes([encodeU32(7), encodeI32(-3), encodeBool(true), encodeOpaque(new Uint8Array([9, 8, 7])), encodeString('*IDN?\n')]);
    const r = new Reader(buf);
    expect(r.u32()).toBe(7);
    expect(r.i32()).toBe(-3);
    expect(r.bool()).toBe(true);
    expect(Array.from(r.opaque())).toEqual([9, 8, 7]);
    expect(r.string()).toBe('*IDN?\n');
    expect(r.remaining).toBe(0);
  });
  it('throws a plain message on a short buffer', () => {
    const r = new Reader(new Uint8Array([0, 0, 0, 9, 1, 2]));
    expect(() => r.opaque()).toThrow('XDR data ended early');
    expect(() => new Reader(new Uint8Array([0, 0])).u32()).toThrow('XDR data ended early');
  });
  it('fixed-length opaque reads n bytes plus padding', () => {
    const r = new Reader(new Uint8Array([1, 2, 3, 0, 0, 0, 0, 4]));
    expect(Array.from(r.fixedOpaque(3))).toEqual([1, 2, 3]);
    expect(r.u32()).toBe(4);
  });
});

import { describe, expect, it } from 'vitest';
import {
  ModbusException, checkResponse, crc16Modbus, decodeRegisters, encodeWords,
  encodeReadRequest, encodeWriteMultipleCoils, encodeWriteMultipleRegisters, encodeWriteSingleCoil,
  encodeWriteSingleRegister, exceptionMessage, parseReadBits, parseReadRegisters,
} from './pdu';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('crc16Modbus', () => {
  it('of 01 03 00 00 00 0A is 0xCDC5 (bytes C5 CD)', () => {
    expect(crc16Modbus(Uint8Array.from([0x01, 0x03, 0x00, 0x00, 0x00, 0x0a]))).toBe(0xcdc5);
  });
  it('of an empty frame is 0xFFFF', () => {
    expect(crc16Modbus(new Uint8Array())).toBe(0xffff);
  });
});

describe('request encoders', () => {
  it('read requests for codes 1 to 4', () => {
    expect(hex(encodeReadRequest(3, 0x006b, 3))).toBe('03006b0003');
    expect(hex(encodeReadRequest(1, 19, 37))).toBe('0100130025');
  });
  it('rejects bad counts', () => {
    expect(() => encodeReadRequest(3, 0, 0)).toThrow(/count/i);
    expect(() => encodeReadRequest(3, 0, 126)).toThrow(/125/);
    expect(() => encodeReadRequest(1, 0, 2001)).toThrow(/2000/);
    expect(() => encodeReadRequest(3, 65536, 1)).toThrow(/address/i);
    expect(() => encodeReadRequest(3, 65535, 2)).toThrow(/past the end/i);
  });
  it('write single coil and register', () => {
    expect(hex(encodeWriteSingleCoil(172, true))).toBe('0500acff00');
    expect(hex(encodeWriteSingleCoil(172, false))).toBe('0500ac0000');
    expect(hex(encodeWriteSingleRegister(1, 3))).toBe('0600010003');
  });
  it('write multiple coils packs bits LSB first', () => {
    const bits = [true, false, true, true, false, false, true, true, true, false];
    expect(hex(encodeWriteMultipleCoils(19, bits))).toBe('0f0013000a02cd01');
  });
  it('write multiple registers', () => {
    expect(hex(encodeWriteMultipleRegisters(1, [0x000a, 0x0102]))).toBe('100001000204000a0102');
  });
});

describe('response decoding', () => {
  it('maps exception codes to plain messages', () => {
    expect(exceptionMessage(1)).toBe('Illegal function');
    expect(exceptionMessage(2)).toBe('Illegal data address');
    expect(exceptionMessage(3)).toBe('Illegal data value');
    expect(exceptionMessage(4)).toBe('Server device failure');
    expect(exceptionMessage(6)).toBe('Server device busy');
    expect(exceptionMessage(10)).toBe('Gateway path unavailable');
    expect(exceptionMessage(11)).toBe('Gateway target device failed to respond');
    expect(exceptionMessage(42)).toMatch(/Unknown/);
  });
  it('checkResponse throws ModbusException with the mapped message', () => {
    const req = encodeReadRequest(3, 0, 1);
    try {
      checkResponse(req, Uint8Array.from([0x83, 0x02]));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ModbusException);
      expect((e as ModbusException).code).toBe(2);
      expect((e as Error).message).toContain('Illegal data address');
      expect((e as Error).message).toContain('function 3');
    }
  });
  it('checkResponse rejects a reply to the wrong function', () => {
    expect(() => checkResponse(encodeReadRequest(3, 0, 1), Uint8Array.from([0x04, 0x02, 0, 1]))).toThrow(/function/);
  });
  it('parses register and bit reads', () => {
    expect(parseReadRegisters(Uint8Array.from([3, 4, 0x02, 0x2b, 0x00, 0x00]), 2)).toEqual([0x022b, 0]);
    expect(parseReadBits(Uint8Array.from([1, 2, 0xcd, 0x01]), 9)).toEqual([true, false, true, true, false, false, true, true, true]);
  });
  it('rejects a short reply', () => {
    expect(() => parseReadRegisters(Uint8Array.from([3, 2, 0, 1]), 2)).toThrow(/short|expected/i);
  });
});

describe('register decode', () => {
  it('u16 and i16', () => {
    expect(decodeRegisters([65535, 1], 'u16', 'big')).toEqual([65535, 1]);
    expect(decodeRegisters([65535, 32768], 'i16', 'big')).toEqual([-1, -32768]);
  });
  it('u32 and i32 in both word orders', () => {
    expect(decodeRegisters([0x0001, 0x0002], 'u32', 'big')).toEqual([0x00010002]);
    expect(decodeRegisters([0x0001, 0x0002], 'u32', 'little')).toEqual([0x00020001]);
    expect(decodeRegisters([0xffff, 0xfffe], 'i32', 'big')).toEqual([-2]);
    expect(decodeRegisters([0xfffe, 0xffff], 'i32', 'little')).toEqual([-2]);
  });
  it('f32 in both word orders', () => {
    // 1.5 = 0x3FC00000
    expect(decodeRegisters([0x3fc0, 0x0000], 'f32', 'big')).toEqual([1.5]);
    expect(decodeRegisters([0x0000, 0x3fc0], 'f32', 'little')).toEqual([1.5]);
    // -123.25 = 0xC2F6_8000
    expect(decodeRegisters([0xc2f6, 0x8000], 'f32', 'big')).toEqual([-123.25]);
    expect(decodeRegisters([0x8000, 0xc2f6], 'f32', 'little')).toEqual([-123.25]);
  });
  it('wide types need an even register count', () => {
    expect(() => decodeRegisters([1, 2, 3], 'f32', 'big')).toThrow(/even/);
  });
  it('encode is the inverse of decode', () => {
    for (const order of ['big', 'little'] as const) {
      expect(decodeRegisters(encodeWords([1.5, -2.25], 'f32', order), 'f32', order)).toEqual([1.5, -2.25]);
      expect(decodeRegisters(encodeWords([4000000000], 'u32', order), 'u32', order)).toEqual([4000000000]);
      expect(decodeRegisters(encodeWords([-5], 'i32', order), 'i32', order)).toEqual([-5]);
    }
    expect(encodeWords([-1], 'i16', 'big')).toEqual([65535]);
  });
  it('encode range checks', () => {
    expect(() => encodeWords([70000], 'u16', 'big')).toThrow(/range/);
    expect(() => encodeWords([1.5], 'u16', 'big')).toThrow(/whole/);
  });
});

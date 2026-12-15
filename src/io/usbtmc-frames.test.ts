import { describe, expect, it } from 'vitest';
import { decodeDevDepMsgIn, encodeDevDepMsgOut, encodeRequestDevDepMsgIn, nextBTag } from './usbtmc-frames';

const ascii = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'));

describe('USBTMC frames', () => {
  it('encodes *IDN?\\n with bTag 1 and EOM to the exact byte vector', () => {
    expect([...encodeDevDepMsgOut(1, ascii('*IDN?\n'), true)]).toEqual(
      [1, 1, 0xFE, 0, 6, 0, 0, 0, 1, 0, 0, 0, 0x2A, 0x49, 0x44, 0x4E, 0x3F, 0x0A, 0, 0]);
  });

  it('pads only to the next multiple of 4 and clears EOM when asked', () => {
    const f = encodeDevDepMsgOut(255, ascii('VOLT'), false);
    expect([...f]).toEqual([1, 255, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0x56, 0x4F, 0x4C, 0x54]);
    const big = encodeDevDepMsgOut(7, new Uint8Array(0x10203), true);
    expect([...big.subarray(4, 8)]).toEqual([3, 2, 1, 0]);
    expect(big.length).toBe(12 + 0x10204);
  });

  it('encodes REQUEST_DEV_DEP_MSG_IN with and without a term char', () => {
    expect([...encodeRequestDevDepMsgIn(2, 1024)]).toEqual([2, 2, 0xFD, 0, 0, 4, 0, 0, 0, 0, 0, 0]);
    expect([...encodeRequestDevDepMsgIn(3, 0x10000, 0x0A)]).toEqual([2, 3, 0xFC, 0, 0, 0, 1, 0, 2, 0x0A, 0, 0]);
  });

  it('decodes a canned DEV_DEP_MSG_IN buffer', () => {
    const payload = 'ACME,X1,123,1.0\n';   // 16 bytes
    const buf = new Uint8Array([2, 5, 0xFA, 0, 16, 0, 0, 0, 1, 0, 0, 0, ...ascii(payload)]);
    const d = decodeDevDepMsgIn(buf);
    expect(d.bTag).toBe(5);
    expect(d.eom).toBe(true);
    expect(Buffer.from(d.data).toString('latin1')).toBe(payload);

    const partial = new Uint8Array([2, 9, 0xF6, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0x31, 0x2C, 0x32, 0]);   // padded
    expect(decodeDevDepMsgIn(partial)).toEqual({ bTag: 9, eom: false, data: new Uint8Array([0x31, 0x2C, 0x32]) });
  });

  it('refuses malformed replies', () => {
    expect(() => decodeDevDepMsgIn(new Uint8Array([2, 1, 0xFE]))).toThrow(/too short/);
    expect(() => decodeDevDepMsgIn(new Uint8Array([1, 1, 0xFE, 0, 0, 0, 0, 0, 1, 0, 0, 0]))).toThrow(/message id 1/);
    expect(() => decodeDevDepMsgIn(new Uint8Array([2, 1, 0x00, 0, 0, 0, 0, 0, 1, 0, 0, 0]))).toThrow(/bTag/);
    expect(() => decodeDevDepMsgIn(new Uint8Array([2, 1, 0xFE, 0, 9, 0, 0, 0, 1, 0, 0, 0, 1, 2]))).toThrow(/9 bytes/);
  });

  it('bTag cycles 1..255 and never 0', () => {
    expect(nextBTag(0)).toBe(1);
    expect(nextBTag(1)).toBe(2);
    expect(nextBTag(254)).toBe(255);
    expect(nextBTag(255)).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import {
  HEADER_SIZE, INITIAL_MESSAGE_ID, MessageReader, MessageType, decodeHeader, encodeHeader, encodeMessage,
  hislipErrorMessage, hislipFatalMessage, nextMessageId,
} from './message';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('HiSLIP header', () => {
  it('Initialize header bytes', () => {
    // 'HS', type 0, control 0, param = version 2.0 << 16 | vendor 'LF', length 7
    expect(hex(encodeHeader(MessageType.Initialize, 0, 0x02004c46, 7))).toBe('4853' + '00' + '00' + '02004c46' + '0000000000000007');
  });

  it('DataEnd header bytes with the first message id', () => {
    expect(hex(encodeHeader(MessageType.DataEnd, 1, INITIAL_MESSAGE_ID, 6))).toBe('4853' + '07' + '01' + 'ffffff00' + '0000000000000006');
  });

  it('a 64-bit length above 2^32', () => {
    expect(hex(encodeHeader(MessageType.Data, 0, 0, 2 ** 33 + 5))).toBe('4853' + '06' + '00' + '00000000' + '0000000200000005');
  });

  it('is 16 bytes and decodes back', () => {
    const h = encodeHeader(MessageType.AsyncMaximumMessageSize, 0, 0, 8);
    expect(h.length).toBe(HEADER_SIZE);
    expect(decodeHeader(h)).toEqual({ type: 15, control: 0, param: 0, length: 8 });
  });

  it('refuses a bad prologue', () => {
    expect(() => decodeHeader(Buffer.from('4854000000000000000000000000000000', 'hex'))).toThrow('Poorly formed message header');
  });

  it('refuses a length JavaScript cannot hold', () => {
    expect(() => decodeHeader(Buffer.from('48530600000000000020000000000000', 'hex'))).toThrow('HiSLIP message too large');
  });

  it('message type numbers follow IVI-6.1', () => {
    expect(MessageType).toMatchObject({
      Initialize: 0, InitializeResponse: 1, FatalError: 2, Error: 3, Data: 6, DataEnd: 7,
      DeviceClearComplete: 8, DeviceClearAcknowledge: 9, Interrupted: 13, AsyncMaximumMessageSize: 15,
      AsyncMaximumMessageSizeResponse: 16, AsyncInitialize: 17, AsyncInitializeResponse: 18,
      AsyncDeviceClear: 19, AsyncServiceRequest: 20, AsyncDeviceClearAcknowledge: 23,
    });
  });
});

describe('HiSLIP message stream', () => {
  it('splits a stream into messages across odd chunk boundaries', () => {
    const wire = Buffer.concat([
      encodeMessage(MessageType.Data, 0, 1, Buffer.from('abc')),
      encodeMessage(MessageType.DataEnd, 0, 1, Buffer.from('de\n')),
      encodeMessage(MessageType.AsyncDeviceClear, 0, 0),
    ]);
    const r = new MessageReader();
    const got: Array<[number, string]> = [];
    for (let i = 0; i < wire.length; i += 5) for (const m of r.push(wire.subarray(i, i + 5))) got.push([m.type, Buffer.from(m.payload).toString()]);
    expect(got).toEqual([[6, 'abc'], [7, 'de\n'], [19, '']]);
  });

  it('refuses a message larger than its limit', () => {
    const r = new MessageReader(4);
    expect(() => r.push(encodeHeader(MessageType.Data, 0, 0, 5))).toThrow('HiSLIP message too large');
  });
});

describe('message ids', () => {
  it('start at 0xFFFFFF00 and step by 2, wrapping at 2^32', () => {
    expect(INITIAL_MESSAGE_ID).toBe(0xffffff00);
    expect(nextMessageId(0xffffff00)).toBe(0xffffff02);
    expect(nextMessageId(0xfffffffe)).toBe(0);
  });
});

describe('error text', () => {
  it.each([
    [0, 'Unidentified error'], [1, 'Unrecognized message type'], [2, 'Unrecognized control code'],
    [3, 'Unrecognized vendor defined message'], [4, 'Message too large'], [9, 'Error code 9'],
  ])('Error %i', (code, text) => {
    expect(hislipErrorMessage(code)).toBe(`Instrument error: ${text}`);
  });

  it.each([
    [0, 'Unidentified error'], [1, 'Poorly formed message header'],
    [2, 'Attempt to use connection without both channels established'], [3, 'Invalid initialization sequence'],
    [4, 'Server refused connection due to maximum number of clients exceeded'], [5, 'Secure connection failed'],
  ])('FatalError %i', (code, text) => {
    expect(hislipFatalMessage(code)).toBe(`Connection ended by the instrument: ${text}`);
  });

  it('appends the instrument detail text', () => {
    expect(hislipErrorMessage(1, 'type 99')).toBe('Instrument error: Unrecognized message type (type 99)');
    expect(hislipFatalMessage(4, '')).toBe('Connection ended by the instrument: Server refused connection due to maximum number of clients exceeded');
  });
});

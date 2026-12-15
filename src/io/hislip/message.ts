// HiSLIP (IVI-6.1, High-Speed LAN Instrument Protocol) message framing.
// Every message is a 16-byte header: 'HS', type u8, control u8, message parameter u32 BE,
// payload length u64 BE, followed by the payload.

export const HEADER_SIZE = 16;
export const HISLIP_PORT = 4880;
/** Protocol version 2.0, sent as major << 8 | minor. */
export const PROTOCOL_VERSION = 0x0200;
export const INITIAL_MESSAGE_ID = 0xffffff00;

export const MessageType = {
  Initialize: 0,
  InitializeResponse: 1,
  FatalError: 2,
  Error: 3,
  AsyncLock: 4,
  AsyncLockResponse: 5,
  Data: 6,
  DataEnd: 7,
  DeviceClearComplete: 8,
  DeviceClearAcknowledge: 9,
  AsyncRemoteLocalControl: 10,
  AsyncRemoteLocalResponse: 11,
  Trigger: 12,
  Interrupted: 13,
  AsyncInterrupted: 14,
  AsyncMaximumMessageSize: 15,
  AsyncMaximumMessageSizeResponse: 16,
  AsyncInitialize: 17,
  AsyncInitializeResponse: 18,
  AsyncDeviceClear: 19,
  AsyncServiceRequest: 20,
  AsyncStatusQuery: 21,
  AsyncStatusResponse: 22,
  AsyncDeviceClearAcknowledge: 23,
  AsyncLockInfo: 24,
  AsyncLockInfoResponse: 25,
  GetDescriptors: 26,
  GetDescriptorsResponse: 27,
  StartTLS: 28,
  AsyncStartTLS: 29,
  AsyncStartTLSResponse: 30,
  EndTLS: 31,
  AsyncEndTLS: 32,
  AsyncEndTLSResponse: 33,
  GetSaslMechanismList: 34,
  GetSaslMechanismListResponse: 35,
  AuthenticationStart: 36,
  AuthenticationExchange: 37,
  AuthenticationResult: 38,
} as const;

export interface Header { type: number; control: number; param: number; length: number }
export interface Message { type: number; control: number; param: number; payload: Uint8Array }

export function encodeHeader(type: number, control: number, param: number, length: number | bigint): Uint8Array {
  const b = Buffer.alloc(HEADER_SIZE);
  b.write('HS', 0, 'latin1');
  b.writeUInt8(type, 2);
  b.writeUInt8(control, 3);
  b.writeUInt32BE(param >>> 0, 4);
  b.writeBigUInt64BE(BigInt(length), 8);
  return b;
}

export function decodeHeader(buf: Uint8Array): Header {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.length < HEADER_SIZE || b[0] !== 0x48 || b[1] !== 0x53) throw new Error('Poorly formed message header');
  const length = b.readBigUInt64BE(8);
  if (length > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('HiSLIP message too large');
  return { type: b[2], control: b[3], param: b.readUInt32BE(4), length: Number(length) };
}

export function encodeMessage(type: number, control: number, param: number, payload: Uint8Array = new Uint8Array()): Uint8Array {
  return Buffer.concat([encodeHeader(type, control, param, payload.length), payload]);
}

export function nextMessageId(id: number): number {
  return (id + 2) >>> 0;
}

/** Splits a HiSLIP byte stream into whole messages. */
export class MessageReader {
  private buf: Buffer = Buffer.alloc(0);

  constructor(private readonly maxPayload = 256 * 1024 * 1024) {}

  push(chunk: Uint8Array): Message[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out: Message[] = [];
    while (this.buf.length >= HEADER_SIZE) {
      const h = decodeHeader(this.buf);
      if (h.length > this.maxPayload) throw new Error('HiSLIP message too large');
      if (this.buf.length < HEADER_SIZE + h.length) break;
      out.push({ type: h.type, control: h.control, param: h.param, payload: Uint8Array.prototype.slice.call(this.buf, HEADER_SIZE, HEADER_SIZE + h.length) });
      this.buf = this.buf.subarray(HEADER_SIZE + h.length);
    }
    return out;
  }
}

const ERROR_CODES: Record<number, string> = {
  0: 'Unidentified error',
  1: 'Unrecognized message type',
  2: 'Unrecognized control code',
  3: 'Unrecognized vendor defined message',
  4: 'Message too large',
};

const FATAL_CODES: Record<number, string> = {
  0: 'Unidentified error',
  1: 'Poorly formed message header',
  2: 'Attempt to use connection without both channels established',
  3: 'Invalid initialization sequence',
  4: 'Server refused connection due to maximum number of clients exceeded',
  5: 'Secure connection failed',
};

function withDetail(text: string, detail?: string): string {
  const d = detail?.trim();
  return d ? `${text} (${d})` : text;
}

/** Plain text for an Error message (the connection stays open). */
export function hislipErrorMessage(code: number, detail?: string): string {
  return withDetail(`Instrument error: ${ERROR_CODES[code] ?? `Error code ${code}`}`, detail);
}

/** Plain text for a FatalError message (the connection is over). */
export function hislipFatalMessage(code: number, detail?: string): string {
  return withDetail(`Connection ended by the instrument: ${FATAL_CODES[code] ?? `Error code ${code}`}`, detail);
}

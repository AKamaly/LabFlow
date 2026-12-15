// USBTMC 1.0 bulk message framing (public USB-IF USBTMC specification, Tables 1 to 4).
// Every bulk message starts with a 12-byte header: MsgID, bTag, ~bTag, 0x00, then 8 message-specific bytes.

export const DEV_DEP_MSG_OUT = 1;
export const REQUEST_DEV_DEP_MSG_IN = 2;
export const DEV_DEP_MSG_IN = 2;
export const HEADER_SIZE = 12;

/** USBTMC class-specific control requests (bRequest) and their status codes. */
export const USBTMC_REQUEST = {
  INITIATE_ABORT_BULK_OUT: 1, CHECK_ABORT_BULK_OUT_STATUS: 2,
  INITIATE_ABORT_BULK_IN: 3, CHECK_ABORT_BULK_IN_STATUS: 4,
  INITIATE_CLEAR: 5, CHECK_CLEAR_STATUS: 6, GET_CAPABILITIES: 7,
} as const;
export const USBTMC_STATUS = { SUCCESS: 0x01, PENDING: 0x02, FAILED: 0x80 } as const;

/** USBTMC interface class and subclass (application-specific, test and measurement). */
export const USBTMC_CLASS = 0xfe;
export const USBTMC_SUBCLASS = 0x03;

/** The next bTag after `prev`: cycles 1..255 and never 0. */
export function nextBTag(prev: number): number {
  return (prev % 255) + 1;
}

function header(msgId: number, bTag: number): Uint8Array {
  if (!Number.isInteger(bTag) || bTag < 1 || bTag > 255) throw new Error(`bTag must be 1 to 255, got ${bTag}.`);
  const h = new Uint8Array(HEADER_SIZE);
  h[0] = msgId;
  h[1] = bTag;
  h[2] = ~bTag & 0xff;
  return h;
}

function putU32(buf: Uint8Array, offset: number, v: number): void {
  new DataView(buf.buffer, buf.byteOffset, buf.byteLength).setUint32(offset, v >>> 0, true);
}

/** DEV_DEP_MSG_OUT: header, transfer size LE32, the EOM bit, the payload, then zero padding to 4 bytes. */
export function encodeDevDepMsgOut(bTag: number, payload: Uint8Array, eom: boolean): Uint8Array {
  const padded = Math.ceil(payload.length / 4) * 4;
  const out = new Uint8Array(HEADER_SIZE + padded);
  out.set(header(DEV_DEP_MSG_OUT, bTag), 0);
  putU32(out, 4, payload.length);
  out[8] = eom ? 0x01 : 0x00;
  out.set(payload, HEADER_SIZE);
  return out;
}

/** REQUEST_DEV_DEP_MSG_IN: asks the device for up to `maxBytes`; bit 1 plus TermChar when `termChar` is given. */
export function encodeRequestDevDepMsgIn(bTag: number, maxBytes: number, termChar?: number): Uint8Array {
  const out = header(REQUEST_DEV_DEP_MSG_IN, bTag);
  putU32(out, 4, maxBytes);
  if (termChar !== undefined) {
    out[8] = 0x02;
    out[9] = termChar & 0xff;
  }
  return out;
}

/** Decodes a DEV_DEP_MSG_IN transfer. Throws on a malformed header or a short payload. */
export function decodeDevDepMsgIn(buf: Uint8Array): { bTag: number; eom: boolean; data: Uint8Array } {
  if (buf.length < HEADER_SIZE) throw new Error(`USBTMC reply is too short (${buf.length} bytes).`);
  if (buf[0] !== DEV_DEP_MSG_IN) throw new Error(`USBTMC reply has message id ${buf[0]}, expected ${DEV_DEP_MSG_IN}.`);
  const bTag = buf[1];
  if (buf[2] !== (~bTag & 0xff)) throw new Error(`USBTMC reply has a bad bTag check byte for bTag ${bTag}.`);
  const size = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(4, true);
  if (HEADER_SIZE + size > buf.length) {
    throw new Error(`USBTMC reply says ${size} bytes but carries ${buf.length - HEADER_SIZE}.`);
  }
  return { bTag, eom: (buf[8] & 0x01) === 1, data: buf.slice(HEADER_SIZE, HEADER_SIZE + size) };
}

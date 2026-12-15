// Modbus PDU codec: requests, responses, exceptions, register decoding and the RTU CRC.
// A PDU is the function code plus its data. Framing (MBAP or unit + CRC) lives in tcp.ts and rtu.ts.

export type RegisterType = 'u16' | 'i16' | 'u32' | 'i32' | 'f32';
export type WordOrder = 'big' | 'little';

const EXCEPTIONS: Record<number, string> = {
  1: 'Illegal function',
  2: 'Illegal data address',
  3: 'Illegal data value',
  4: 'Server device failure',
  5: 'Acknowledge, the device needs more time',
  6: 'Server device busy',
  7: 'Negative acknowledge',
  8: 'Memory parity error',
  9: 'Reserved exception code 9',
  10: 'Gateway path unavailable',
  11: 'Gateway target device failed to respond',
};

export function exceptionMessage(code: number): string {
  return EXCEPTIONS[code] ?? `Unknown exception code ${code}`;
}

export class ModbusException extends Error {
  constructor(readonly fn: number, readonly code: number) {
    super(`Modbus device refused function ${fn}: ${exceptionMessage(code)} (code ${code}).`);
    this.name = 'ModbusException';
  }
}

/** CRC-16/MODBUS. Put the result on the wire low byte first. */
export function crc16Modbus(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

function checkAddress(address: number, count: number): void {
  if (!Number.isInteger(address) || address < 0 || address > 0xffff) throw new Error(`Modbus address ${address} is outside 0 to 65535.`);
  if (address + count > 0x10000) throw new Error(`Modbus request runs past the end of the address space (address ${address}, count ${count}).`);
}

function u16(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}

export function encodeReadRequest(fn: 1 | 2 | 3 | 4, address: number, count: number): Uint8Array {
  const max = fn <= 2 ? 2000 : 125;
  if (!Number.isInteger(count) || count < 1) throw new Error('Modbus count must be a whole number of at least 1.');
  if (count > max) throw new Error(`Modbus function ${fn} reads at most ${max} values per request.`);
  checkAddress(address, count);
  return Uint8Array.from([fn, ...u16(address), ...u16(count)]);
}

export function encodeWriteSingleCoil(address: number, value: boolean): Uint8Array {
  checkAddress(address, 1);
  return Uint8Array.from([5, ...u16(address), value ? 0xff : 0x00, 0x00]);
}

export function encodeWriteSingleRegister(address: number, value: number): Uint8Array {
  checkAddress(address, 1);
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new Error(`Register word ${value} is outside 0 to 65535.`);
  return Uint8Array.from([6, ...u16(address), ...u16(value)]);
}

export function encodeWriteMultipleCoils(address: number, values: boolean[]): Uint8Array {
  if (values.length < 1 || values.length > 1968) throw new Error('Modbus function 15 writes 1 to 1968 coils per request.');
  checkAddress(address, values.length);
  const bytes = new Array<number>(Math.ceil(values.length / 8)).fill(0);
  values.forEach((v, i) => {
    if (v) bytes[i >> 3] |= 1 << (i & 7);
  });
  return Uint8Array.from([15, ...u16(address), ...u16(values.length), bytes.length, ...bytes]);
}

export function encodeWriteMultipleRegisters(address: number, words: number[]): Uint8Array {
  if (words.length < 1 || words.length > 123) throw new Error('Modbus function 16 writes 1 to 123 registers per request.');
  checkAddress(address, words.length);
  for (const w of words) if (!Number.isInteger(w) || w < 0 || w > 0xffff) throw new Error(`Register word ${w} is outside 0 to 65535.`);
  return Uint8Array.from([16, ...u16(address), ...u16(words.length), words.length * 2, ...words.flatMap(u16)]);
}

/** Throws ModbusException for an exception reply, and an Error for a reply to a different function. */
export function checkResponse(request: Uint8Array, response: Uint8Array): void {
  if (response.length < 1) throw new Error('Modbus reply was empty.');
  const fn = request[0];
  if (response[0] === (fn | 0x80)) {
    if (response.length < 2) throw new Error('Modbus exception reply was cut short.');
    throw new ModbusException(fn, response[1]);
  }
  if (response[0] !== fn) throw new Error(`Modbus device answered function ${response[0]} to a function ${fn} request.`);
}

export function parseReadRegisters(response: Uint8Array, count: number): number[] {
  if (response.length < 2 + count * 2 || response[1] !== count * 2) {
    throw new Error(`Modbus reply was short: expected ${count * 2} data bytes.`);
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push((response[2 + i * 2] << 8) | response[3 + i * 2]);
  return out;
}

export function parseReadBits(response: Uint8Array, count: number): boolean[] {
  const bytes = Math.ceil(count / 8);
  if (response.length < 2 + bytes || response[1] !== bytes) throw new Error(`Modbus reply was short: expected ${bytes} data bytes.`);
  return Array.from({ length: count }, (_, i) => ((response[2 + (i >> 3)] >> (i & 7)) & 1) === 1);
}

/** Checks the echo of a write: FC 5, 6, 15 and 16 answer with address and value or quantity. */
export function checkWriteEcho(request: Uint8Array, response: Uint8Array): void {
  if (response.length < 5 || request[1] !== response[1] || request[2] !== response[2] || request[3] !== response[3] || request[4] !== response[4]) {
    throw new Error('Modbus device did not echo the write correctly.');
  }
}

const WIDE: Record<RegisterType, number> = { u16: 1, i16: 1, u32: 2, i32: 2, f32: 2 };
export const registersPerValue = (t: RegisterType): number => WIDE[t];

export function decodeRegisters(words: number[], type: RegisterType, order: WordOrder): number[] {
  const w = WIDE[type];
  if (words.length % w !== 0) throw new Error(`Decoding ${type} needs an even number of registers.`);
  const dv = new DataView(new ArrayBuffer(4));
  const out: number[] = [];
  for (let i = 0; i < words.length; i += w) {
    if (w === 1) {
      out.push(type === 'i16' ? (words[i] << 16) >> 16 : words[i]);
      continue;
    }
    const [hi, lo] = order === 'big' ? [words[i], words[i + 1]] : [words[i + 1], words[i]];
    dv.setUint16(0, hi);
    dv.setUint16(2, lo);
    out.push(type === 'u32' ? dv.getUint32(0) : type === 'i32' ? dv.getInt32(0) : dv.getFloat32(0));
  }
  return out;
}

export function encodeWords(values: number[], type: RegisterType, order: WordOrder): number[] {
  const dv = new DataView(new ArrayBuffer(4));
  const out: number[] = [];
  for (const v of values) {
    if (!Number.isFinite(v)) throw new Error('Cannot write a value that is not a finite number.');
    if (type !== 'f32' && !Number.isInteger(v)) throw new Error(`${type} needs a whole number, got ${v}.`);
    const range: Record<string, [number, number]> = { u16: [0, 0xffff], i16: [-0x8000, 0x7fff], u32: [0, 0xffffffff], i32: [-0x80000000, 0x7fffffff] };
    if (type !== 'f32' && (v < range[type][0] || v > range[type][1])) throw new Error(`${v} is out of range for ${type}.`);
    if (type === 'u16') out.push(v);
    else if (type === 'i16') out.push(v & 0xffff);
    else {
      if (type === 'u32') dv.setUint32(0, v);
      else if (type === 'i32') dv.setInt32(0, v);
      else dv.setFloat32(0, v);
      const pair = [dv.getUint16(0), dv.getUint16(2)];
      out.push(...(order === 'big' ? pair : pair.reverse()));
    }
  }
  return out;
}

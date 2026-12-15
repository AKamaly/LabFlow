// The Modbus client contract and the high-level operations that sit on any framing.
import {
  checkResponse, checkWriteEcho, decodeRegisters, encodeReadRequest, encodeWriteMultipleCoils, encodeWriteMultipleRegisters,
  encodeWriteSingleCoil, encodeWriteSingleRegister, encodeWords, parseReadBits, parseReadRegisters, registersPerValue,
  type RegisterType, type WordOrder,
} from './pdu';

export interface ModbusClient {
  readonly resource: string;
  readonly unit: number;
  /** Sends one request PDU and gives the reply PDU. Exchanges run one at a time. */
  transact(pdu: Uint8Array, signal?: AbortSignal): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface ModbusOpts { timeoutMs: number }
export const DEFAULT_MODBUS_TIMEOUT_MS = 1000;

export function abortError(signal?: AbortSignal): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error && reason.name === 'AbortError') return reason;
  return new DOMException('The run was aborted.', 'AbortError');
}

async function call(c: ModbusClient, request: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
  const response = await c.transact(request, signal);
  checkResponse(request, response);
  return response;
}

export async function readBits(c: ModbusClient, fn: 1 | 2, address: number, count: number, signal?: AbortSignal): Promise<boolean[]> {
  return parseReadBits(await call(c, encodeReadRequest(fn, address, count), signal), count);
}

/** Reads `count` registers (not values) and decodes them. */
export async function readRegisters(c: ModbusClient, fn: 3 | 4, address: number, count: number, decode: RegisterType, order: WordOrder, signal?: AbortSignal): Promise<number[]> {
  const w = registersPerValue(decode);
  if (count % w !== 0) throw new Error(`Reading ${decode} needs a register count that is a multiple of ${w}.`);
  const words = parseReadRegisters(await call(c, encodeReadRequest(fn, address, count), signal), count);
  return decodeRegisters(words, decode, order);
}

async function write(c: ModbusClient, request: Uint8Array, signal?: AbortSignal): Promise<void> {
  checkWriteEcho(request, await call(c, request, signal));
}

export const writeCoil = (c: ModbusClient, address: number, value: boolean, signal?: AbortSignal) => write(c, encodeWriteSingleCoil(address, value), signal);
export const writeCoils = (c: ModbusClient, address: number, values: boolean[], signal?: AbortSignal) => write(c, encodeWriteMultipleCoils(address, values), signal);

/** One value. A 16-bit value goes out as function 6, a 32-bit one as function 16 over two registers. */
export async function writeRegister(c: ModbusClient, address: number, value: number, encode: RegisterType, order: WordOrder, signal?: AbortSignal): Promise<void> {
  const words = encodeWords([value], encode, order);
  await write(c, words.length === 1 ? encodeWriteSingleRegister(address, words[0]) : encodeWriteMultipleRegisters(address, words), signal);
}

/** Function 16. Values are encoded one after another, so f32 values take two registers each. */
export async function writeRegisters(c: ModbusClient, address: number, values: number[], encode: RegisterType, order: WordOrder, signal?: AbortSignal): Promise<void> {
  await write(c, encodeWriteMultipleRegisters(address, encodeWords(values, encode, order)), signal);
}

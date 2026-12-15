// Modbus RTU framing (unit, PDU, CRC low byte first) over a serial port.
import { abortError, DEFAULT_MODBUS_TIMEOUT_MS, type ModbusClient, type ModbusOpts } from './client';
import { crc16Modbus } from './pdu';
import type { Parity } from './address';

/** The slice of a serial port the client needs. The real one wraps serialport; tests inject a fake. */
export interface RtuPort {
  write(data: Uint8Array): Promise<void>;
  onData(cb: (chunk: Uint8Array) => void): () => void;
  close(): Promise<void>;
}

export type PortFactory = (path: string, baud: number, parity: Parity) => Promise<RtuPort>;

export const openSerialPort: PortFactory = async (path, baud, parity) => {
  const { SerialPort } = await import('serialport');
  const port = await new Promise<InstanceType<typeof SerialPort>>((resolve, reject) => {
    const p = new SerialPort({ path, baudRate: baud, dataBits: 8, stopBits: 1, parity, autoOpen: false });
    p.open((err) => (err ? reject(new Error(`Could not open serial port ${path}: ${err.message}`)) : resolve(p)));
  });
  return {
    write: (data) => new Promise((resolve, reject) => port.write(Buffer.from(data), (e) => (e ? reject(e) : port.drain((e2) => (e2 ? reject(e2) : resolve()))))),
    onData: (cb) => { const h = (b: Buffer) => cb(b); port.on('data', h); return () => port.off('data', h); },
    close: () => new Promise((resolve) => { if (!port.isOpen) return resolve(); port.close(() => resolve()); }),
  };
};

/** Total frame length (unit + PDU + CRC) once enough bytes are in to know it, else null. */
function expectedLength(buf: Uint8Array): number | null {
  if (buf.length < 2) return null;
  const fn = buf[1];
  if (fn & 0x80) return 5;
  if (fn >= 1 && fn <= 4) return buf.length < 3 ? null : 5 + buf[2];
  if (fn === 5 || fn === 6 || fn === 15 || fn === 16) return 8;
  return 5; // unknown function: let the CRC check decide
}

export class ModbusRtuClient implements ModbusClient {
  private tail: Promise<unknown> = Promise.resolve();
  private closed = false;
  private chunks: number[] = [];
  private listener: ((buf: Uint8Array) => void) | null = null;
  private off: () => void;

  constructor(readonly resource: string, readonly unit: number, private readonly port: RtuPort, private readonly timeoutMs = DEFAULT_MODBUS_TIMEOUT_MS) {
    this.off = port.onData((c) => {
      this.chunks.push(...c);
      this.listener?.(Uint8Array.from(this.chunks));
    });
  }

  static async open(path: string, baud: number, unit: number, parity: Parity = 'none', opts: Partial<ModbusOpts> = {}, factory: PortFactory = openSerialPort): Promise<ModbusRtuClient> {
    const port = await factory(path, baud, parity);
    return new ModbusRtuClient(`MODBUS-RTU::${path}::${baud}::${unit}${parity === 'none' ? '' : `::parity=${parity}`}`, unit, port, opts.timeoutMs ?? DEFAULT_MODBUS_TIMEOUT_MS);
  }

  transact(pdu: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
    const run = () => this.exchange(pdu, signal);
    const p = this.tail.then(run, run);
    this.tail = p.catch(() => undefined);
    return p;
  }

  private exchange(pdu: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
    if (this.closed) return Promise.reject(new Error('The Modbus session is closed.'));
    if (signal?.aborted) return Promise.reject(abortError(signal));
    const frame = new Uint8Array(pdu.length + 3);
    frame[0] = this.unit;
    frame.set(pdu, 1);
    const crc = crc16Modbus(frame.subarray(0, pdu.length + 1));
    frame[pdu.length + 1] = crc & 0xff;
    frame[pdu.length + 2] = crc >>> 8;
    this.chunks = []; // drop stale bytes from a late or garbled earlier reply
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = (fn: () => void) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); this.listener = null; fn(); };
      const onAbort = () => finish(() => reject(abortError(signal)));
      this.listener = (buf) => {
        const need = expectedLength(buf);
        if (need === null || buf.length < need) return;
        const body = buf.subarray(0, need);
        const got = body[need - 2] | (body[need - 1] << 8);
        if (crc16Modbus(body.subarray(0, need - 2)) !== got) return finish(() => reject(new Error('Modbus RTU reply failed its CRC check.')));
        if (body[0] !== this.unit) return finish(() => reject(new Error(`Modbus reply came from unit ${body[0]}, expected ${this.unit}.`)));
        finish(() => resolve(Uint8Array.from(body.subarray(1, need - 2))));
      };
      timer = setTimeout(() => finish(() => reject(new Error(`Modbus device did not answer within ${this.timeoutMs} ms.`))), this.timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.port.write(frame).catch((e: Error) => finish(() => reject(new Error(`Modbus write failed: ${e.message}`))));
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.listener = null;
    this.off();
    await this.port.close();
  }
}

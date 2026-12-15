// Serial transport over the `serialport` package. Data bits, parity, stop bits and flow control are settable
// (the VISA ASRL attributes); anything left out is 8N1 with no flow control.
import { SerialPort } from 'serialport';
import type { SerialParity, SerialSettings } from './contracts';
import { normalizeSerialSettings, serialDevicePath, type SerialPortInfo } from './serial-ports';
import { ClosedError, ReadBuffer, type Transport } from './transport';

export type { SerialSettings } from './contracts';
export { SERIAL_FLOW_CONTROLS, SERIAL_PARITIES, normalizeSerialSettings } from './serial-ports';

export interface SerialPortCtorOptions {
  path: string; baudRate: number; dataBits: 5 | 6 | 7 | 8; parity: SerialParity; stopBits: 1 | 1.5 | 2;
  rtscts: boolean; xon: boolean; xoff: boolean; autoOpen: false;
}

/** The slice of serialport's SerialPort that this transport uses, so tests can inject a fake. */
export interface SerialPortLike {
  readonly isOpen: boolean;
  open(cb: (err: Error | null) => void): void;
  write(data: Buffer, cb: (err: Error | null | undefined) => void): boolean;
  drain(cb: (err: Error | null) => void): void;
  flush(cb: (err: Error | null) => void): void;
  close(cb: (err: Error | null) => void): void;
  on(event: 'data', fn: (d: Buffer) => void): unknown;
  on(event: 'error', fn: (e: Error) => void): unknown;
  on(event: 'close', fn: () => void): unknown;
}

export type SerialPortFactory = (opts: SerialPortCtorOptions) => SerialPortLike;

const realFactory: SerialPortFactory = (opts) => new SerialPort(opts) as unknown as SerialPortLike;

export class SerialTransport implements Transport {
  private reader = new ReadBuffer();

  constructor(private port: SerialPortLike, private path: string) {
    port.on('data', (d) => this.reader.push(d));
    port.on('error', (e) => this.reader.fail(new ClosedError(`Lost connection to ${path}: ${e.message}`)));
    port.on('close', () => this.reader.fail(new ClosedError(`The serial port ${path} closed.`)));
  }

  write(data: string): Promise<void> {
    if (this.reader.failed) return Promise.reject(new ClosedError());
    return new Promise((resolve, reject) => {
      this.port.write(Buffer.from(data, 'latin1'), (err) => {
        if (err) return reject(new ClosedError(`Could not write to ${this.path}: ${err.message}`));
        this.port.drain((e) => (e ? reject(new ClosedError(`Could not write to ${this.path}: ${e.message}`)) : resolve()));
      });
    });
  }

  read(opts: { timeoutMs: number; termination: string }): Promise<string> {
    return this.reader.read(opts);
  }

  readBytes(count: number, opts: { timeoutMs: number }): Promise<string> {
    return this.reader.readBytes(count, opts);
  }

  /** Drops buffered input on both sides. */
  clear(): Promise<void> {
    this.reader.clear();
    return new Promise((resolve, reject) => this.port.flush((e) => (e ? reject(e) : resolve())));
  }

  /** Rejects a pending read at once, then closes the port. */
  close(): Promise<void> {
    this.reader.fail(new ClosedError());
    if (!this.port.isOpen) return Promise.resolve();
    return new Promise((resolve) => this.port.close(() => resolve()));
  }
}

export interface OpenSerialOptions extends SerialSettings {
  timeoutMs: number;
  /** For tests: the system, and the port list that numbers COMn on macOS. */
  platform?: NodeJS.Platform;
  listPorts?: () => Promise<SerialPortInfo[]>;
}

async function listRealPorts(): Promise<SerialPortInfo[]> {
  return (await SerialPort.list()).map((p) => ({ path: p.path, manufacturer: p.manufacturer, vendorId: p.vendorId, productId: p.productId, pnpId: p.pnpId }));
}

/**
 * Opens a serial port at `baud` with the given line settings (8N1, no flow control by default). `path` is a
 * device path or COMn (from ASRLn::INSTR), which serialDevicePath turns into this system's device.
 */
export async function openSerial(path: string, baud: number, opts: OpenSerialOptions,
  factory: SerialPortFactory = realFactory): Promise<SerialTransport> {
  const s = normalizeSerialSettings(opts);
  const device = await serialDevicePath(path, opts.platform ?? process.platform, opts.listPorts ?? listRealPorts);
  const port = factory({ path: device, baudRate: baud, dataBits: s.dataBits, parity: s.parity, stopBits: s.stopBits,
    rtscts: s.flowControl === 'rts-cts', xon: s.flowControl === 'xon-xoff', xoff: s.flowControl === 'xon-xoff', autoOpen: false });
  return new Promise((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      reject(new Error(`Could not open ${device} within ${opts.timeoutMs} ms.`));
    }, opts.timeoutMs);
    port.open((err) => {
      clearTimeout(timer);
      if (timedOut) {
        if (!err && port.isOpen) port.close(() => {});
        return;
      }
      if (err) reject(new Error(`Could not open ${device}: ${err.message}`));
      else resolve(new SerialTransport(port, device));
    });
  });
}

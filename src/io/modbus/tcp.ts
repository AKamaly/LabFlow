// Modbus TCP framing (MBAP header) over a net.Socket.
import net from 'node:net';
import { abortError, DEFAULT_MODBUS_TIMEOUT_MS, type ModbusClient, type ModbusOpts } from './client';

export type SocketFactory = (host: string, port: number, signal?: AbortSignal) => Promise<net.Socket>;

export const connectSocket: SocketFactory = (host, port, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const s = net.connect({ host, port });
    s.setNoDelay(true);
    const onAbort = () => { s.destroy(); reject(abortError(signal)); };
    signal?.addEventListener('abort', onAbort, { once: true });
    s.once('connect', () => { signal?.removeEventListener('abort', onAbort); resolve(s); });
    s.once('error', (e) => { signal?.removeEventListener('abort', onAbort); reject(new Error(`Could not connect to Modbus device ${host}:${port}: ${e.message}`)); });
  });

interface Pending { txid: number; resolve(pdu: Uint8Array): void; reject(e: Error): void }

export class ModbusTcpClient implements ModbusClient {
  private buf = Buffer.alloc(0);
  private txid = 0;
  private pending: Pending | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(readonly resource: string, readonly unit: number, private readonly socket: net.Socket, private readonly timeoutMs = DEFAULT_MODBUS_TIMEOUT_MS) {
    socket.on('data', (d) => this.onData(d));
    socket.on('error', (e) => this.fail(new Error(`Modbus connection error: ${e.message}`)));
    socket.on('close', () => { this.closed = true; this.fail(new Error('Modbus connection closed by the device.')); });
  }

  static async open(host: string, port: number, unit: number, opts: Partial<ModbusOpts> = {}, factory: SocketFactory = connectSocket, signal?: AbortSignal): Promise<ModbusTcpClient> {
    const socket = await factory(host, port, signal);
    return new ModbusTcpClient(`MODBUS-TCP::${host}::${port}::${unit}`, unit, socket, opts.timeoutMs ?? DEFAULT_MODBUS_TIMEOUT_MS);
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
    this.txid = (this.txid + 1) & 0xffff;
    const txid = this.txid;
    const frame = Buffer.alloc(7 + pdu.length);
    frame.writeUInt16BE(txid, 0);
    frame.writeUInt16BE(0, 2);
    frame.writeUInt16BE(pdu.length + 1, 4);
    frame[6] = this.unit;
    frame.set(pdu, 7);
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const done = (fn: () => void) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); this.pending = null; fn(); };
      const onAbort = () => done(() => reject(abortError(signal)));
      this.pending = { txid, resolve: (r) => done(() => resolve(r)), reject: (e) => done(() => reject(e)) };
      timer = setTimeout(() => done(() => reject(new Error(`Modbus device did not answer within ${this.timeoutMs} ms.`))), this.timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.socket.write(frame, (err) => { if (err) this.pending?.reject(new Error(`Modbus write failed: ${err.message}`)); });
    });
  }

  private onData(d: Buffer): void {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 7) {
      const length = this.buf.readUInt16BE(4);
      if (this.buf.readUInt16BE(2) !== 0 || length < 2 || length > 254) {
        this.buf = Buffer.alloc(0);
        this.fail(new Error('Modbus TCP reply had a bad header.'));
        return;
      }
      const total = 6 + length;
      if (this.buf.length < total) return;
      const frame = this.buf.subarray(0, total);
      this.buf = this.buf.subarray(total);
      const p = this.pending;
      if (!p || frame.readUInt16BE(0) !== p.txid) continue; // a late answer to an earlier request
      if (frame[6] !== this.unit) p.reject(new Error(`Modbus reply came from unit ${frame[6]}, expected ${this.unit}.`));
      else p.resolve(Uint8Array.from(frame.subarray(7)));
    }
  }

  private fail(e: Error): void {
    this.pending?.reject(e);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.fail(new Error('The Modbus session was closed.'));
    this.socket.destroy();
  }
}

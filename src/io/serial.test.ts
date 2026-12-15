import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { openSerial, type SerialPortLike, type SerialPortCtorOptions } from './serial';

class FakePort extends EventEmitter implements SerialPortLike {
  static last: FakePort;
  isOpen = false;
  written: string[] = [];
  flushed = 0;
  constructor(public opts: SerialPortCtorOptions, private failOpen = false) {
    super();
    FakePort.last = this;
  }
  open(cb: (err: Error | null) => void) {
    setTimeout(() => {
      if (this.failOpen) return cb(new Error('Resource busy'));
      this.isOpen = true;
      cb(null);
    }, 1);
  }
  write(data: Buffer, cb: (err: Error | null | undefined) => void) {
    this.written.push(data.toString('latin1'));
    cb(null);
    return true;
  }
  drain(cb: (err: Error | null) => void) { cb(null); }
  flush(cb: (err: Error | null) => void) { this.flushed++; cb(null); }
  close(cb: (err: Error | null) => void) { this.isOpen = false; setTimeout(() => { this.emit('close'); cb(null); }, 1); }
  destroy() { this.isOpen = false; this.emit('close'); }
  feed(s: string) { this.emit('data', Buffer.from(s, 'latin1')); }
}

const factory = (o: SerialPortCtorOptions) => new FakePort(o);

describe('serial transport', () => {
  it('opens 8N1 at the given baud and runs a query', async () => {
    const t = await openSerial('/dev/cu.usbserial-1', 115200, { timeoutMs: 500 }, factory);
    const port = FakePort.last;
    expect(port.opts).toMatchObject({ path: '/dev/cu.usbserial-1', baudRate: 115200, dataBits: 8, parity: 'none', stopBits: 1,
      rtscts: false, xon: false, xoff: false, autoOpen: false });
    await t.write('*IDN?\n');
    expect(port.written).toEqual(['*IDN?\n']);
    const p = t.read({ timeoutMs: 500, termination: '\n' });
    port.feed('ACME,');
    port.feed('S1,0,1\r\nNEXT\n');
    expect(await p).toBe('ACME,S1,0,1');
    expect(await t.read({ timeoutMs: 500, termination: '\n' })).toBe('NEXT');
    await t.close();
  });

  it('opens with data bits, parity, stop bits and flow control', async () => {
    const t = await openSerial('/dev/cu.x', 19200, { timeoutMs: 500, dataBits: 7, parity: 'even', stopBits: 2, flowControl: 'rts-cts' }, factory);
    expect(FakePort.last.opts).toMatchObject({ baudRate: 19200, dataBits: 7, parity: 'even', stopBits: 2, rtscts: true, xon: false, xoff: false });
    await t.close();
    const u = await openSerial('/dev/cu.x', 9600, { timeoutMs: 500, dataBits: 5, parity: 'space', stopBits: 1.5, flowControl: 'xon-xoff' }, factory);
    expect(FakePort.last.opts).toMatchObject({ dataBits: 5, parity: 'space', stopBits: 1.5, rtscts: false, xon: true, xoff: true });
    await u.close();
    await expect(openSerial('/dev/cu.x', 9600, { timeoutMs: 500, dataBits: 9 as never }, factory)).rejects.toThrow('Data bits 9 is not 5, 6, 7 or 8.');
  });

  it('opens ASRLn::INSTR (path COMn) as COMn on Windows and /dev/ttyS(n-1) on Linux', async () => {
    const w = await openSerial('COM3', 9600, { timeoutMs: 500, platform: 'win32' }, factory);
    expect(FakePort.last.opts.path).toBe('COM3');
    await w.close();
    const l = await openSerial('COM3', 9600, { timeoutMs: 500, platform: 'linux' }, factory);
    expect(FakePort.last.opts.path).toBe('/dev/ttyS2');
    await l.close();
    const m = await openSerial('COM1', 9600, { timeoutMs: 500, platform: 'darwin', listPorts: async () => [{ path: '/dev/cu.Bluetooth-Incoming-Port' }, { path: '/dev/cu.usbserial-9' }] }, factory);
    expect(FakePort.last.opts.path).toBe('/dev/cu.usbserial-9');
    await m.close();
  });

  it('reads exactly N bytes, line feeds included', async () => {
    const t = await openSerial('/dev/cu.x', 9600, { timeoutMs: 500 }, factory);
    const p = t.readBytes(5, { timeoutMs: 500 });
    FakePort.last.feed('#1\n');
    FakePort.last.feed('\x00\xffrest\n');
    expect(Buffer.from(await p, 'latin1')).toEqual(Buffer.from([0x23, 0x31, 0x0a, 0x00, 0xff]));
    expect(await t.read({ timeoutMs: 500, termination: '\n' })).toBe('rest');
    await expect(t.readBytes(3, { timeoutMs: 20 })).rejects.toMatchObject({ name: 'TimeoutError' });
    await t.close();
  });

  it('times out', async () => {
    const t = await openSerial('/dev/cu.x', 9600, { timeoutMs: 500 }, factory);
    await expect(t.read({ timeoutMs: 30, termination: '\n' })).rejects.toMatchObject({ name: 'TimeoutError' });
    await t.close();
  });

  it('close rejects a blocked read at once', async () => {
    const t = await openSerial('/dev/cu.x', 9600, { timeoutMs: 500 }, factory);
    const p = t.read({ timeoutMs: 10_000, termination: '\n' }).then(() => 'resolved', (e: Error) => e.name);
    const t0 = performance.now();
    void t.close();
    expect(await p).toBe('ClosedError');
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it('clear drops buffered input and flushes the port', async () => {
    const t = await openSerial('/dev/cu.x', 9600, { timeoutMs: 500 }, factory);
    FakePort.last.feed('stale\n');
    await t.clear();
    expect(FakePort.last.flushed).toBe(1);
    await expect(t.read({ timeoutMs: 20, termination: '\n' })).rejects.toMatchObject({ name: 'TimeoutError' });
    await t.close();
  });

  it('reports a port that will not open', async () => {
    await expect(openSerial('/dev/cu.busy', 9600, { timeoutMs: 500 }, (o) => new FakePort(o, true)))
      .rejects.toThrow('Could not open /dev/cu.busy: Resource busy');
  });
});

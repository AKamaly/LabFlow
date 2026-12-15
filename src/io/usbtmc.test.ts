import { describe, expect, it } from 'vitest';
import { decodeDevDepMsgIn } from './usbtmc-frames';
import { openUsbtmc, type UsbDeviceLike, type UsbEndpointLike, type UsbInterfaceLike } from './usbtmc';

const BULK = 2;

/**
 * A fake USBTMC instrument. It parses DEV_DEP_MSG_OUT frames, answers *IDN? and queues the reply for
 * the next REQUEST_DEV_DEP_MSG_IN, split in `chunk`-byte transfers.
 */
class FakeInstrument {
  outFrames: Uint8Array[] = [];
  controls: number[] = [];
  clearPolls = 1;
  halted = 0;
  silent = false;
  chunk = 1 << 20;
  pendingIn: ((err: unknown, actual: number) => void) | null = null;
  private inBuf: Buffer | null = null;
  private reply = Buffer.alloc(0);
  private replyTag = 0;
  released = false;
  closed = false;
  private requestMax = 0;

  bulkOut: UsbEndpointLike = {
    direction: 'out', transferType: BULK, descriptor: { bEndpointAddress: 0x02, wMaxPacketSize: 512 },
    clearHalt: (cb) => { this.halted++; cb(undefined); },
    makeTransfer: (_timeout, cb) => ({
      submit: (buf: Buffer) => {
        const frame = new Uint8Array(buf);
        this.outFrames.push(frame);
        if (frame[0] === 1) {
          const size = frame[4] | (frame[5] << 8) | (frame[6] << 16) | (frame[7] << 24);
          const text = Buffer.from(frame.subarray(12, 12 + size)).toString('latin1');
          if (text === '*IDN?\n') this.reply = Buffer.concat([this.reply, Buffer.from('ACME,U1,SN9,2.0\n')]);
        } else if (frame[0] === 2) {
          this.replyTag = frame[1];
          this.requestMax = frame[4] | (frame[5] << 8) | (frame[6] << 16) | (frame[7] << 24);
        }
        setTimeout(() => cb(undefined, buf, buf.length), 0);
        return {};
      },
      cancel: () => false,
    }),
  };

  bulkIn: UsbEndpointLike = {
    direction: 'in', transferType: BULK, descriptor: { bEndpointAddress: 0x81, wMaxPacketSize: 512 },
    clearHalt: (cb) => cb(undefined),
    makeTransfer: (timeout, cb) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return {
        submit: (buf: Buffer) => {
          this.inBuf = buf;
          if (this.silent) {
            this.pendingIn = (err, actual) => cb(err as never, buf, actual);
            timer = setTimeout(() => {
              this.pendingIn = null;
              cb(Object.assign(new Error('LIBUSB_TRANSFER_TIMED_OUT'), { errno: 2 }) as never, buf, 0);
            }, timeout);
            return {};
          }
          const n = Math.min(this.reply.length, this.chunk, this.requestMax);
          const data = this.reply.subarray(0, n);
          this.reply = this.reply.subarray(n);
          const eom = this.reply.length === 0 ? 1 : 0;
          const header = Buffer.from([2, this.replyTag, ~this.replyTag & 0xff, 0, n & 0xff, (n >> 8) & 0xff, 0, 0, eom, 0, 0, 0]);
          const frame = Buffer.concat([header, data]);
          frame.copy(buf);
          setTimeout(() => cb(undefined, buf, frame.length), 0);
          return {};
        },
        cancel: () => {
          if (!this.pendingIn) return false;
          clearTimeout(timer);
          const p = this.pendingIn;
          this.pendingIn = null;
          setTimeout(() => p(Object.assign(new Error('LIBUSB_TRANSFER_CANCELLED'), { errno: 3 }), 0), 0);
          return true;
        },
      };
    },
  };

  iface: UsbInterfaceLike = {
    interfaceNumber: 0,
    descriptor: { bInterfaceClass: 0xFE, bInterfaceSubClass: 0x03 },
    endpoints: [this.bulkIn, this.bulkOut],
    claim: () => {},
    release: (_close, cb) => { this.released = true; cb(undefined); },
    isKernelDriverActive: () => false,
    detachKernelDriver: () => {},
  };

  device: UsbDeviceLike = {
    deviceDescriptor: { idVendor: 0x0957, idProduct: 0x1755, iSerialNumber: 3, iManufacturer: 1, iProduct: 2 },
    configDescriptor: { interfaces: [[{ bInterfaceClass: 0xFE, bInterfaceSubClass: 0x03 }]] },
    interfaces: [
      { ...this.iface, interfaceNumber: 1, descriptor: { bInterfaceClass: 0x03, bInterfaceSubClass: 0 } },
      this.iface,
    ],
    open: () => {},
    close: () => { this.closed = true; },
    getStringDescriptor: (i, cb) => cb(undefined, ['', 'ACME', 'Meter', 'SN9'][i]),
    controlTransfer: (_bm, req, _v, _i, len, cb) => {
      this.controls.push(req);
      let reply: number[];
      if (req === 5) reply = [1];                              // INITIATE_CLEAR: SUCCESS
      else if (req === 6) reply = this.clearPolls-- > 0 ? [2, 0] : [1, 0];   // CHECK_CLEAR_STATUS: PENDING, then SUCCESS
      else reply = [0x80];
      setTimeout(() => cb?.(undefined, Buffer.from(reply.slice(0, len as number))), 0);
    },
  };
}

const addr = { kind: 'usbtmc' as const, vid: 0x0957, pid: 0x1755, serial: 'SN9' };

describe('USBTMC transport', () => {
  it('claims the USBTMC interface and runs a query', async () => {
    const fake = new FakeInstrument();
    const t = await openUsbtmc(addr, { timeoutMs: 500 }, () => [fake.device]);
    await t.write('*IDN?\n');
    expect([...fake.outFrames[0]]).toEqual([1, 1, 0xFE, 0, 6, 0, 0, 0, 1, 0, 0, 0, 0x2A, 0x49, 0x44, 0x4E, 0x3F, 0x0A, 0, 0]);
    expect(await t.read({ timeoutMs: 500, termination: '\n' })).toBe('ACME,U1,SN9,2.0');
    expect(fake.outFrames[1][0]).toBe(2);
    expect(fake.outFrames[1][1]).toBe(2);
    await t.close();
    expect(fake.released).toBe(true);
    expect(fake.closed).toBe(true);
  });

  it('reads a reply that arrives in several transfers until EOM', async () => {
    const fake = new FakeInstrument();
    fake.chunk = 5;
    const t = await openUsbtmc(addr, { timeoutMs: 500 }, () => [fake.device]);
    await t.write('*IDN?\n');
    expect(await t.read({ timeoutMs: 500, termination: '\n' })).toBe('ACME,U1,SN9,2.0');
    const requests = fake.outFrames.filter((f) => f[0] === 2);
    expect(requests.length).toBe(4);   // 16 bytes in 5-byte pieces
    await t.close();
  });

  it('bTag cycles 1..255, never 0', async () => {
    const fake = new FakeInstrument();
    const t = await openUsbtmc(addr, { timeoutMs: 500 }, () => [fake.device]);
    for (let i = 0; i < 300; i++) await t.write('X');
    const tags = fake.outFrames.map((f) => f[1]);
    expect(tags.slice(0, 3)).toEqual([1, 2, 3]);
    expect(tags[254]).toBe(255);
    expect(tags[255]).toBe(1);
    expect(tags.includes(0)).toBe(false);
    for (const f of fake.outFrames) expect(f[2]).toBe(~f[1] & 0xff);
    await t.close();
  });

  it('clear sends INITIATE_CLEAR and polls CHECK_CLEAR_STATUS', async () => {
    const fake = new FakeInstrument();
    fake.clearPolls = 2;
    const t = await openUsbtmc(addr, { timeoutMs: 500 }, () => [fake.device]);
    await t.clear();
    expect(fake.controls).toEqual([5, 6, 6, 6]);
    expect(fake.halted).toBe(1);
    await t.close();
  });

  it('a silent device times out', async () => {
    const fake = new FakeInstrument();
    fake.silent = true;
    const t = await openUsbtmc(addr, { timeoutMs: 500 }, () => [fake.device]);
    await expect(t.read({ timeoutMs: 40, termination: '\n' })).rejects.toMatchObject({ name: 'TimeoutError' });
    await t.close();
  });

  it('close rejects a blocked read at once', async () => {
    const fake = new FakeInstrument();
    fake.silent = true;
    const t = await openUsbtmc(addr, { timeoutMs: 500 }, () => [fake.device]);
    const p = t.read({ timeoutMs: 10_000, termination: '\n' }).then(() => 'resolved', (e: Error) => e.name);
    await new Promise((r) => setTimeout(r, 20));
    const t0 = performance.now();
    const closing = t.close();
    expect(await p).toBe('ClosedError');
    expect(performance.now() - t0).toBeLessThan(100);
    await closing;
    expect(fake.closed).toBe(true);
  });

  it('names a missing device', async () => {
    const fake = new FakeInstrument();
    await expect(openUsbtmc({ ...addr, serial: 'OTHER' }, { timeoutMs: 500 }, () => [fake.device]))
      .rejects.toThrow('No USB instrument USB0::0x0957::0x1755::OTHER::INSTR is connected.');
  });

  it('on Windows, a device bound to another driver is reported with the WinUSB and NI-VISA way out', async () => {
    const fake = new FakeInstrument();
    const device = { ...fake.device, open: () => { throw new Error('LIBUSB_ERROR_NOT_SUPPORTED'); } };
    await expect(openUsbtmc(addr, { timeoutMs: 500, platform: 'win32' }, () => [device]))
      .rejects.toThrow('Could not open USB0::0x0957::0x1755::SN9::INSTR: LIBUSB_ERROR_NOT_SUPPORTED. On Windows, LabFlow talks to USB instruments through WinUSB: bind the instrument to WinUSB with Zadig, or install NI-VISA and LabFlow uses it instead.');
    // The Mac keeps the plain message.
    await expect(openUsbtmc(addr, { timeoutMs: 500, platform: 'darwin' }, () => [device]))
      .rejects.toThrow('No USB instrument USB0::0x0957::0x1755::SN9::INSTR is connected.');
  });

  it('decodes what it sends back', () => {
    expect(() => decodeDevDepMsgIn(new Uint8Array(4))).toThrow();
  });
});

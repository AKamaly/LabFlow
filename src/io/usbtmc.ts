// USBTMC transport over libusb (the `usb` package). Bulk-OUT carries DEV_DEP_MSG_OUT, Bulk-IN answers
// REQUEST_DEV_DEP_MSG_IN; a reply is complete at the EOM bit.
import { formatResource } from './resource';
import { ClosedError, TimeoutError, stripTermination, type ResourceAddress, type Transport } from './transport';
import {
  USBTMC_CLASS, USBTMC_REQUEST, USBTMC_STATUS, USBTMC_SUBCLASS, HEADER_SIZE,
  decodeDevDepMsgIn, encodeDevDepMsgOut, encodeRequestDevDepMsgIn, nextBTag,
} from './usbtmc-frames';

export * from './usbtmc-frames';

// The slices of the `usb` package's legacy API this file uses, so tests can inject fakes.
type UsbCallbackError = (Error & { errno?: number }) | undefined;
export interface UsbTransferLike { submit(buf: Buffer): unknown; cancel(): boolean }
export interface UsbEndpointLike {
  direction: 'in' | 'out';
  transferType: number;
  descriptor: { bEndpointAddress: number; wMaxPacketSize: number };
  makeTransfer(timeout: number, cb: (err: UsbCallbackError, buf: Buffer, actual: number) => void): UsbTransferLike;
  clearHalt(cb: (err: UsbCallbackError) => void): void;
}
export interface UsbInterfaceLike {
  interfaceNumber: number;
  descriptor: { bInterfaceClass: number; bInterfaceSubClass: number };
  endpoints: UsbEndpointLike[];
  claim(): void;
  release(closeEndpoints: boolean, cb: (err: UsbCallbackError) => void): void;
  isKernelDriverActive(): boolean;
  detachKernelDriver(): void;
}
export interface UsbDeviceLike {
  deviceDescriptor: { idVendor: number; idProduct: number; iSerialNumber: number; iManufacturer: number; iProduct: number };
  configDescriptor?: { interfaces: { bInterfaceClass: number; bInterfaceSubClass: number }[][] };
  interfaces?: UsbInterfaceLike[];
  open(): void;
  close(): void;
  getStringDescriptor(index: number, cb: (err?: Error, value?: string) => void): void;
  controlTransfer(bmRequestType: number, bRequest: number, wValue: number, wIndex: number, dataOrLength: number | Buffer,
    cb?: (err: UsbCallbackError, buf?: Buffer | number) => void): unknown;
}
export type UsbDeviceSource = () => UsbDeviceLike[] | Promise<UsbDeviceLike[]>;

const TRANSFER_TYPE_BULK = 2;
const LIBUSB_TRANSFER_TIMED_OUT = 2;
const LIBUSB_TRANSFER_CANCELLED = 3;
const LIBUSB_ERROR_TIMEOUT = -7;
/** Class request, interface recipient, device to host. */
const CLASS_IN_INTERFACE = 0xa1;
const MAX_OUT_PAYLOAD = 1 << 20;
const MAX_IN_REQUEST = 1 << 16;

/** Every attached USB device. `usb` is loaded lazily so that importing this file never needs libusb. */
export const realUsbDevices: UsbDeviceSource = async () => {
  const { getDeviceList } = await import('usb');
  return getDeviceList() as unknown as UsbDeviceLike[];
};

/** True when the device's active configuration has a USBTMC interface. Needs no open. */
export function hasUsbtmcInterface(dev: UsbDeviceLike): boolean {
  try {
    return (dev.configDescriptor?.interfaces ?? []).some((alts) =>
      alts.some((d) => d.bInterfaceClass === USBTMC_CLASS && d.bInterfaceSubClass === USBTMC_SUBCLASS));
  } catch {
    return false;
  }
}

function stringDescriptor(dev: UsbDeviceLike, index: number): Promise<string | undefined> {
  if (!index) return Promise.resolve(undefined);
  return new Promise((resolve) => dev.getStringDescriptor(index, (err, value) => resolve(err ? undefined : value?.trim())));
}

/** Reads serial number, manufacturer and product strings. The device must be open. */
export async function readUsbStrings(dev: UsbDeviceLike): Promise<{ serial?: string; manufacturer?: string; product?: string }> {
  const d = dev.deviceDescriptor;
  return {
    serial: await stringDescriptor(dev, d.iSerialNumber),
    manufacturer: await stringDescriptor(dev, d.iManufacturer),
    product: await stringDescriptor(dev, d.iProduct),
  };
}

function isTimeout(err: UsbCallbackError): boolean {
  return err?.errno === LIBUSB_TRANSFER_TIMED_OUT || err?.errno === LIBUSB_ERROR_TIMEOUT;
}

interface Pending { transfer: UsbTransferLike; reject(e: Error): void }

export class UsbtmcTransport implements Transport {
  private tag = 0;
  private closed = false;
  private pending = new Set<Pending>();

  constructor(private dev: UsbDeviceLike, private iface: UsbInterfaceLike, private bulkIn: UsbEndpointLike,
    private bulkOut: UsbEndpointLike, private label: string, private timeoutMs: number) {}

  private bTag(): number {
    this.tag = nextBTag(this.tag);
    return this.tag;
  }

  private transfer(ep: UsbEndpointLike, buf: Buffer, timeoutMs: number): Promise<Buffer> {
    if (this.closed) return Promise.reject(new ClosedError());
    return new Promise((resolve, reject) => {
      let entry: Pending | null = null;
      const transfer = ep.makeTransfer(Math.max(1, Math.round(timeoutMs)), (err, out, actual) => {
        if (entry) this.pending.delete(entry);
        if (this.closed || err?.errno === LIBUSB_TRANSFER_CANCELLED) return reject(new ClosedError());
        if (isTimeout(err)) return reject(new TimeoutError());
        if (err) return reject(new ClosedError(`USB transfer to ${this.label} failed: ${err.message}`));
        resolve(out.subarray(0, actual));
      });
      entry = { transfer, reject };
      this.pending.add(entry);
      try {
        transfer.submit(buf);
      } catch (e) {
        this.pending.delete(entry);
        reject(new ClosedError(`USB transfer to ${this.label} failed: ${(e as Error).message}`));
      }
    });
  }

  async write(data: string): Promise<void> {
    const bytes = new Uint8Array(Buffer.from(data, 'latin1'));
    let offset = 0;
    do {
      const piece = bytes.subarray(offset, offset + MAX_OUT_PAYLOAD);
      offset += piece.length;
      const frame = encodeDevDepMsgOut(this.bTag(), piece, offset >= bytes.length);
      await this.transfer(this.bulkOut, Buffer.from(frame), this.timeoutMs);
    } while (offset < bytes.length);
  }

  async read(opts: { timeoutMs: number; termination: string }): Promise<string> {
    const deadline = Date.now() + opts.timeoutMs;
    const left = () => {
      const ms = deadline - Date.now();
      if (ms <= 0) throw new TimeoutError();
      return ms;
    };
    const packet = this.bulkIn.descriptor.wMaxPacketSize || 64;
    const inSize = Math.ceil((HEADER_SIZE + MAX_IN_REQUEST + 3) / packet) * packet;
    const chunks: Buffer[] = [];
    for (;;) {
      const tag = this.bTag();
      await this.transfer(this.bulkOut, Buffer.from(encodeRequestDevDepMsgIn(tag, MAX_IN_REQUEST)), left());
      const raw = await this.transfer(this.bulkIn, Buffer.alloc(inSize), left());
      const msg = decodeDevDepMsgIn(new Uint8Array(raw));
      if (msg.bTag !== tag) throw new Error(`${this.label} answered bTag ${msg.bTag} to request ${tag}.`);
      chunks.push(Buffer.from(msg.data));
      if (msg.eom) break;
    }
    return stripTermination(Buffer.concat(chunks).toString('latin1'), opts.termination);
  }

  private control(bRequest: number, length: number): Promise<Buffer> {
    if (this.closed) return Promise.reject(new ClosedError());
    return new Promise((resolve, reject) => {
      this.dev.controlTransfer(CLASS_IN_INTERFACE, bRequest, 0, this.iface.interfaceNumber, length, (err, buf) => {
        if (err) reject(new Error(`USB control request to ${this.label} failed: ${err.message}`));
        else resolve(Buffer.isBuffer(buf) ? buf : Buffer.alloc(0));
      });
    });
  }

  /** Device clear: INITIATE_CLEAR, poll CHECK_CLEAR_STATUS until it leaves PENDING, then clear the Bulk-OUT halt. */
  async clear(): Promise<void> {
    const deadline = Date.now() + this.timeoutMs;
    const start = await this.control(USBTMC_REQUEST.INITIATE_CLEAR, 1);
    if (start[0] !== USBTMC_STATUS.SUCCESS) throw new Error(`${this.label} refused the device clear (status 0x${(start[0] ?? 0).toString(16)}).`);
    for (;;) {
      const st = await this.control(USBTMC_REQUEST.CHECK_CLEAR_STATUS, 2);
      if (st[0] === USBTMC_STATUS.SUCCESS) break;
      if (st[0] !== USBTMC_STATUS.PENDING) throw new Error(`${this.label} failed the device clear (status 0x${(st[0] ?? 0).toString(16)}).`);
      if (Date.now() > deadline) throw new TimeoutError();
      await new Promise((r) => setTimeout(r, 5));
    }
    await new Promise<void>((resolve, reject) => this.bulkOut.clearHalt((e) => (e ? reject(e) : resolve())));
  }

  /** Cancels transfers and rejects pending operations at once, then releases the interface and closes the device. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const pending = [...this.pending];
    for (const p of pending) {
      p.reject(new ClosedError());
      try {
        p.transfer.cancel();
      } catch { /* already done */ }
    }
    // libusb refuses to release an interface with transfers in flight; give cancellations a moment.
    const until = Date.now() + 500;
    while (this.pending.size && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
    await new Promise<void>((resolve) => {
      try {
        this.iface.release(true, () => resolve());
      } catch {
        resolve();
      }
    });
    try {
      this.dev.close();
    } catch { /* already closed */ }
  }
}

/**
 * Windows: libusb opens only devices bound to WinUSB. A USBTMC instrument usually comes up bound to the
 * vendor's or NI's driver, and then open or claim fails. The hint names both ways out.
 */
export function windowsUsbHint(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? 'On Windows, LabFlow talks to USB instruments through WinUSB: bind the instrument to WinUSB with Zadig, or install NI-VISA and LabFlow uses it instead.'
    : '';
}

function withHint(message: string, platform: NodeJS.Platform): string {
  const hint = windowsUsbHint(platform);
  return hint ? `${message.replace(/\.?$/, '.')} ${hint}` : message;
}

/** Finds the device for `addr`, claims its USBTMC interface (class 0xFE, subclass 0x03) and returns a transport. */
export async function openUsbtmc(addr: Extract<ResourceAddress, { kind: 'usbtmc' }>, opts: { timeoutMs: number; platform?: NodeJS.Platform },
  devices: UsbDeviceSource = realUsbDevices): Promise<UsbtmcTransport> {
  const label = formatResource(addr);
  const platform = opts.platform ?? process.platform;
  const candidates = (await devices()).filter((d) =>
    d.deviceDescriptor.idVendor === addr.vid && d.deviceDescriptor.idProduct === addr.pid);
  let openFailure: Error | undefined;
  for (const dev of candidates) {
    try {
      dev.open();
    } catch (e) {
      openFailure = e as Error;
      continue;
    }
    const { serial } = await readUsbStrings(dev);
    if (serial !== addr.serial) {
      try { dev.close(); } catch { /* ignore */ }
      continue;
    }
    try {
      const iface = (dev.interfaces ?? []).find((i) =>
        i.descriptor.bInterfaceClass === USBTMC_CLASS && i.descriptor.bInterfaceSubClass === USBTMC_SUBCLASS);
      if (!iface) throw new Error('it has no USBTMC interface');
      if (process.platform === 'linux') {
        try {
          if (iface.isKernelDriverActive()) iface.detachKernelDriver();
        } catch { /* not fatal */ }
      }
      iface.claim();
      const bulk = iface.endpoints.filter((e) => e.transferType === TRANSFER_TYPE_BULK);
      const bulkIn = bulk.find((e) => e.direction === 'in');
      const bulkOut = bulk.find((e) => e.direction === 'out');
      if (!bulkIn || !bulkOut) throw new Error('its USBTMC interface has no bulk endpoints');
      return new UsbtmcTransport(dev, iface, bulkIn, bulkOut, label, opts.timeoutMs);
    } catch (e) {
      try { dev.close(); } catch { /* ignore */ }
      throw new Error(withHint(`Could not open ${label}: ${(e as Error).message}`, platform));
    }
  }
  // On Windows a device that is plugged in but bound to another driver cannot even be opened, so say so.
  if (platform === 'win32' && openFailure) throw new Error(withHint(`Could not open ${label}: ${openFailure.message}`, platform));
  throw new Error(`No USB instrument ${label} is connected.`);
}

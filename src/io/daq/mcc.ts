// Measurement Computing (MCC) devices over MCC's uldaq library (Universal Library for Linux and macOS), called
// through an FfiBinding (the native host). uldaq is built and installed from MCC's own source release, which puts
// libuldaq.dylib in /usr/local/lib. LabFlow never installs it.
//
// Channel names: analog inputs 0, 1, ... (AI0 and CH0 also work), analog outputs 0, 1, ... (AO0, DAC0), digital ports
// AUXPORT, FIRSTPORTA, FIRSTPORTB (or the DigitalPortType number). Prototypes and enum values follow uldaq.h.
// Verified against a fake library with the same function names; NOT against a real device.
import { defaultBinding, findLibrary, type FfiArg, type FfiBinding, type FfiCallResult, type FfiLibSpec, type VendorLibrary } from '../ffi';
import { DAQ_ERR, DaqError, type DaqAiOptions, type DaqAoOptions, type DaqDevice, type DaqDeviceInfo, type ScanBlock, type ScanStarted, type Sleep } from './types';

export const ULDAQ_LIBRARY: VendorLibrary = {
  name: 'MCC uldaq',
  candidates: {
    darwin: ['/usr/local/lib/libuldaq.dylib', '/opt/homebrew/lib/libuldaq.dylib'],
    linux: ['/usr/local/lib/libuldaq.so', '/usr/lib/libuldaq.so'],
  },
  envVar: 'LABFLOW_ULDAQ_LIBRARY',
  installFrom: "MCC's website",
};

/** uldaq.h struct DaqDeviceDescriptor (712 bytes). */
export const ULDAQ_STRUCTS: Record<string, Record<string, string>> = {
  DaqDeviceDescriptor: {
    productName: 'char [64]', productId: 'unsigned int', devInterface: 'int', devString: 'char [64]', uniqueId: 'char [64]', reserved: 'char [512]',
  },
};

/**
 * The uldaq functions this driver calls. Enums are int; DaqDeviceHandle is long long. TransferStatus (three 64-bit
 * counters and 64 reserved bytes) is passed as plain memory.
 */
export const ULDAQ_PROTOS = {
  inventory: 'int ulGetDaqDeviceInventory(int interfaceTypes, DaqDeviceDescriptor *daqDevDescriptors, unsigned int *numDescriptors)',
  create: 'long long ulCreateDaqDevice(DaqDeviceDescriptor daqDevDescriptor)',
  connect: 'int ulConnectDaqDevice(long long daqDeviceHandle)',
  disconnect: 'int ulDisconnectDaqDevice(long long daqDeviceHandle)',
  release: 'int ulReleaseDaqDevice(long long daqDeviceHandle)',
  ain: 'int ulAIn(long long daqDeviceHandle, int channel, int inputMode, int range, int flags, double *data)',
  aout: 'int ulAOut(long long daqDeviceHandle, int channel, int range, int flags, double data)',
  din: 'int ulDIn(long long daqDeviceHandle, int portType, unsigned long long *data)',
  dout: 'int ulDOut(long long daqDeviceHandle, int portType, unsigned long long data)',
  dconfig: 'int ulDConfigPort(long long daqDeviceHandle, int portType, int direction)',
  ainScan: 'int ulAInScan(long long daqDeviceHandle, int lowChan, int highChan, int inputMode, int range, int samplesPerChan, double *rate, int options, int flags, double *data)',
  ainScanStatus: 'int ulAInScanStatus(long long daqDeviceHandle, int *status, void *xferStatus)',
  ainScanStop: 'int ulAInScanStop(long long daqDeviceHandle)',
  errMsg: 'int ulGetErrMsg(int errCode, char *errMsg)',
} as const;

/** uldaq.h values used here. */
export const UL = {
  ANY_IFC: 7, USB_IFC: 1, ETHERNET_IFC: 4,
  AI_DIFFERENTIAL: 1, AI_SINGLE_ENDED: 2,
  DD_INPUT: 1, DD_OUTPUT: 2,
  SO_CONTINUOUS: 8,
  SS_IDLE: 0, SS_RUNNING: 1,
  ERR_MSG_LEN: 512,
} as const;

/** The Range values from uldaq.h that this pack offers. */
export const MCC_RANGES = { BIP60VOLTS: 1, BIP10VOLTS: 5, BIP5VOLTS: 6, BIP1VOLTS: 11, UNI10VOLTS: 1005, UNI5VOLTS: 1006 } as const;
export type MccRange = keyof typeof MCC_RANGES;
export const MCC_PORTS: Record<string, number> = { AUXPORT: 1, FIRSTPORTA: 10, FIRSTPORTB: 11 };
export const MCC_INTERFACES = { ANY: UL.ANY_IFC, USB: UL.USB_IFC, ETHERNET: UL.ETHERNET_IFC } as const;
const MAX_DEVICES = 16;
const TRANSFER_STATUS_I64 = 11;

export interface MccOpenOptions {
  /** The device's unique id (serial), its product name, or '' for the first device found. */
  identifier: string;
  interface?: keyof typeof MCC_INTERFACES;
  library?: string;
  binding?: FfiBinding;
  /** Used while a scan waits for data. */
  sleep: Sleep;
}

interface Descriptor { productName: string; productId: number; devInterface: number; devString: string; uniqueId: string; reserved: string }

/** Opens an MCC device. Throws LibraryMissingError when uldaq is not installed, DaqError otherwise. */
export async function openMcc(opts: MccOpenOptions, signal: AbortSignal): Promise<DaqDevice> {
  const path = findLibrary(ULDAQ_LIBRARY, { override: opts.library });
  const ul = new Uldaq(opts.binding ?? defaultBinding('The MCC uldaq library'), { path, structs: ULDAQ_STRUCTS });
  const inv = await ul.call('inventory', [MCC_INTERFACES[opts.interface ?? 'ANY'], { $mem: { struct: 'DaqDeviceDescriptor' }, n: MAX_DEVICES },
    { $mem: 'u32', n: 1, init: [MAX_DEVICES] }], signal);
  await ul.check(inv, 'ulGetDaqDeviceInventory', DAQ_ERR.open);
  const count = Math.min(MAX_DEVICES, (inv.outs[2] as number[])[0]);
  const found = (inv.outs[1] as Descriptor[]).slice(0, count);
  const want = opts.identifier.trim();
  if (!found.length) throw new DaqError(DAQ_ERR.open, 'No MCC device was found. Check the cable, and that no other program has the device open.');
  const desc = want ? found.find((d) => d.uniqueId === want || d.productName.toLowerCase() === want.toLowerCase()) : found[0];
  if (!desc) {
    throw new DaqError(DAQ_ERR.open, `No MCC device matches "${want}". Found: ${found.map((d) => `${d.productName} (${d.uniqueId})`).join(', ')}.`);
  }
  const cr = await ul.call('create', [desc as unknown as Record<string, unknown>], signal);
  const handle = Number(cr.ret);
  if (!handle) throw new DaqError(DAQ_ERR.open, `uldaq could not create a handle for ${desc.productName} (${desc.uniqueId}).`);
  const dev = new MccDevice(ul, handle, desc, opts.sleep);
  const c = await ul.call('connect', [handle], signal);
  if (Number(c.ret) !== 0) {
    await ul.call('release', [handle]).catch(() => {});
    await ul.check(c, 'ulConnectDaqDevice', DAQ_ERR.open);
  }
  return dev;
}

export class Uldaq {
  constructor(readonly binding: FfiBinding, readonly lib: FfiLibSpec) {}

  call(fn: keyof typeof ULDAQ_PROTOS, args: FfiArg[], signal?: AbortSignal): Promise<FfiCallResult> {
    return this.binding.call(this.lib, ULDAQ_PROTOS[fn], args, { signal });
  }

  async errorText(code: number): Promise<string> {
    try {
      const r = await this.call('errMsg', [code, { $mem: 'char', n: UL.ERR_MSG_LEN }]);
      return String(r.outs[1] ?? '').trim();
    } catch {
      return '';
    }
  }

  /** Throws a DaqError naming the UL error when the return code is not ERR_NO_ERROR. */
  async check(r: FfiCallResult, fn: string, code: number = DAQ_ERR.vendor): Promise<void> {
    const rc = Number(r.ret);
    if (rc === 0) return;
    const text = await this.errorText(rc);
    throw new DaqError(code, `${fn} failed: UL error ${rc}${text ? ` (${text})` : ''}.`);
  }
}

function num(name: string, prefixes: RegExp, what: string): number {
  const m = prefixes.exec(name.trim());
  if (!m) throw new DaqError(DAQ_ERR.input, `"${name}" is not an MCC ${what} channel. Use a channel number such as 0.`);
  return Number(m[1]);
}
const aiNum = (c: string) => num(c, /^(?:AI|CH)?(\d+)$/i, 'analog input');
const aoNum = (c: string) => num(c, /^(?:AO|DAC)?(\d+)$/i, 'analog output');

export function mccPort(name: string): number {
  const n = name.trim().toUpperCase();
  if (n in MCC_PORTS) return MCC_PORTS[n];
  if (/^\d+$/.test(n)) return Number(n);
  throw new DaqError(DAQ_ERR.input, `"${name}" is not an MCC digital port. Use AUXPORT, FIRSTPORTA, FIRSTPORTB or a DigitalPortType number.`);
}

export function mccRange(name: unknown, fallback: MccRange): number {
  const n = typeof name === 'string' && name ? name.toUpperCase() : fallback;
  const v = (MCC_RANGES as Record<string, number>)[n];
  if (v === undefined) throw new DaqError(DAQ_ERR.input, `"${String(name)}" is not a range this pack knows. Use one of ${Object.keys(MCC_RANGES).join(', ')}.`);
  return v;
}

const modeOf = (m: unknown): number => (String(m ?? '').toUpperCase() === 'DIFFERENTIAL' ? UL.AI_DIFFERENTIAL : UL.AI_SINGLE_ENDED);

interface McScan { key: string; n: number; buffer: number; perRead: number; rate: number; read: number; channels: string[] }

export class MccDevice implements DaqDevice {
  readonly info: DaqDeviceInfo;
  private readonly generation: number | undefined;
  private directions = new Map<number, number>();
  private scan: McScan | undefined;
  private closed = false;
  private static keys = 0;

  constructor(private readonly ul: Uldaq, private readonly handle: number, desc: Descriptor, private readonly sleep: Sleep) {
    this.generation = ul.binding.generation();
    this.info = { vendor: 'MCC', model: desc.productName, serial: desc.uniqueId, simulated: false, resource: `MCC ${desc.productName} ${desc.uniqueId}` };
  }

  private alive(): void {
    if (this.closed) throw new DaqError(DAQ_ERR.session, `${this.info.resource} is closed.`);
    if (this.ul.binding.generation() !== this.generation) {
      throw new DaqError(DAQ_ERR.session, `The connection to ${this.info.resource} was lost because the native library host restarted. Open the device again.`);
    }
  }

  async aiRead(channels: string[], opts: DaqAiOptions, signal: AbortSignal): Promise<number[]> {
    this.alive();
    const range = mccRange(opts.range, 'BIP10VOLTS');
    const mode = modeOf(opts.mode);
    const out: number[] = [];
    for (const c of channels) {
      const r = await this.ul.call('ain', [this.handle, aiNum(c), mode, range, 0, { $mem: 'f64', n: 1 }], signal);
      await this.ul.check(r, 'ulAIn');
      out.push((r.outs[5] as number[])[0]);
    }
    return out;
  }

  async aoWrite(channels: string[], values: number[], opts: DaqAoOptions, signal: AbortSignal): Promise<void> {
    this.alive();
    const range = mccRange(opts.range, 'UNI5VOLTS');
    for (let i = 0; i < channels.length; i++) {
      const r = await this.ul.call('aout', [this.handle, aoNum(channels[i]), range, 0, values[i]], signal);
      await this.ul.check(r, 'ulAOut');
    }
  }

  /** Sets a port's direction once. Some ports are fixed; then the read or write itself reports the problem. */
  private async direction(port: number, dir: number, signal: AbortSignal): Promise<void> {
    if (this.directions.get(port) === dir) return;
    const r = await this.ul.call('dconfig', [this.handle, port, dir], signal);
    if (Number(r.ret) === 0) this.directions.set(port, dir);
  }

  async diRead(lines: string[], signal: AbortSignal): Promise<number[]> {
    this.alive();
    const out: number[] = [];
    for (const l of lines) {
      const port = mccPort(l);
      await this.direction(port, UL.DD_INPUT, signal);
      const r = await this.ul.call('din', [this.handle, port, { $mem: 'u64', n: 1 }], signal);
      await this.ul.check(r, 'ulDIn');
      out.push((r.outs[2] as number[])[0]);
    }
    return out;
  }

  async doWrite(lines: string[], values: number[], signal: AbortSignal): Promise<void> {
    this.alive();
    for (let i = 0; i < lines.length; i++) {
      const port = mccPort(lines[i]);
      const v = values[i];
      if (!Number.isInteger(v) || v < 0) throw new DaqError(DAQ_ERR.input, `${lines[i]}: a port value must be a whole number of 0 or more, not ${v}.`);
      await this.direction(port, UL.DD_OUTPUT, signal);
      const r = await this.ul.call('dout', [this.handle, port, v], signal);
      await this.ul.check(r, 'ulDOut');
    }
  }

  async scanStart(channels: string[], rate: number, scansPerRead: number, opts: DaqAiOptions, signal: AbortSignal): Promise<ScanStarted> {
    this.alive();
    if (this.scan) throw new DaqError(DAQ_ERR.scan, 'A scan is already running on this device. Stop it first.');
    const nums = channels.map(aiNum);
    if (nums.some((c, i) => c !== nums[0] + i)) {
      throw new DaqError(DAQ_ERR.input, 'MCC scans read a run of channels in order, such as 0, 1, 2, 3.');
    }
    const n = nums.length;
    // The circular buffer holds ten reads, and at least one second of data.
    const buffer = Math.max(scansPerRead * 10, Math.ceil(rate));
    const key = `mcc:${this.handle}:${++MccDevice.keys}`;
    const r = await this.ul.call('ainScan', [this.handle, nums[0], nums[n - 1], modeOf(opts.mode), mccRange(opts.range, 'BIP10VOLTS'), buffer,
      { $mem: 'f64', n: 1, init: [rate] }, UL.SO_CONTINUOUS, 0, { $mem: 'f64', n: n * buffer, keep: key }], signal);
    if (Number(r.ret) !== 0) await this.ul.binding.freeKept(key);
    await this.ul.check(r, 'ulAInScan', DAQ_ERR.scan);
    const actual = (r.outs[6] as number[])[0];
    this.scan = { key, n, buffer, perRead: scansPerRead, rate: actual, read: 0, channels };
    return { rate: actual, channels, scansPerRead };
  }

  /** Scans acquired since the start, from ulAInScanStatus, and whether the scan still runs. */
  private async status(signal: AbortSignal): Promise<{ scans: number; running: boolean }> {
    const r = await this.ul.call('ainScanStatus', [this.handle, { $mem: 'i32', n: 1 }, { $mem: 'i64', n: TRANSFER_STATUS_I64 }], signal);
    await this.ul.check(r, 'ulAInScanStatus', DAQ_ERR.scan);
    return { scans: (r.outs[2] as number[])[0], running: (r.outs[1] as number[])[0] === UL.SS_RUNNING };
  }

  private overrun(s: McScan): DaqError {
    return new DaqError(DAQ_ERR.scan, `The MCC scan buffer (${s.buffer} scans) overran because LabFlow read too slowly. Read more often, or read more scans each time.`);
  }

  async scanRead(signal: AbortSignal): Promise<ScanBlock> {
    this.alive();
    const s = this.scan;
    if (!s) throw new DaqError(DAQ_ERR.scan, 'No scan is running. Start one with Scan Start.');
    let st = await this.status(signal);
    while (st.scans - s.read < s.perRead) {
      if (!st.running) throw new DaqError(DAQ_ERR.scan, 'The MCC scan stopped before enough data arrived.');
      const wait = ((s.perRead - (st.scans - s.read)) / s.rate) * 1000;
      await this.sleep(Math.min(Math.max(wait, 1), 50), signal);
      st = await this.status(signal);
    }
    if (st.scans - s.read > s.buffer) throw this.overrun(s);
    const start = s.read % s.buffer;
    const first = Math.min(s.perRead, s.buffer - start);
    const flat = await this.ul.binding.readKept(s.key, 'f64', start * s.n, first * s.n, signal) as number[];
    if (first < s.perRead) flat.push(...(await this.ul.binding.readKept(s.key, 'f64', 0, (s.perRead - first) * s.n, signal) as number[]));
    // The library kept writing while we copied: if it lapped the part we read, those samples are not trustworthy.
    const after = await this.status(signal);
    if (after.scans - s.read > s.buffer) throw this.overrun(s);
    s.read += s.perRead;
    return { data: Array.from({ length: s.n }, (_, c) => Array.from({ length: s.perRead }, (_, k) => flat[k * s.n + c])), backlog: after.scans - s.read };
  }

  async scanStop(): Promise<void> {
    this.alive();
    const s = this.scan;
    if (!s) return;
    this.scan = undefined;
    const r = await this.ul.call('ainScanStop', [this.handle]);
    await this.ul.binding.freeKept(s.key);
    await this.ul.check(r, 'ulAInScanStop', DAQ_ERR.scan);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.ul.binding.generation() !== this.generation) return;
    const s = this.scan;
    this.scan = undefined;
    if (s) {
      await this.ul.call('ainScanStop', [this.handle]).catch(() => {});
      await this.ul.binding.freeKept(s.key);
    }
    await this.ul.call('disconnect', [this.handle]).catch(() => {});
    await this.ul.call('release', [this.handle]).catch(() => {});
  }
}

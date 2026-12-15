// LabJack T-series (T4, T7, T8) over LabJack's LJM library, called through an FfiBinding (the native host).
// LJM ships with LabJack's own macOS installer as /usr/local/lib/libLabJackM.dylib. LabFlow never installs it.
//
// Channel names are LJM register names: AIN0, DAC0, FIO0, EIO3, and so on. Prototypes follow LabJack's LJM
// User's Guide. Verified against a fake library with the same function names; NOT against a real device.
import { defaultBinding, findLibrary, type FfiArg, type FfiBinding, type FfiCallResult, type FfiLibSpec, type VendorLibrary } from '../ffi';
import { DAQ_ERR, DaqError, type DaqAiOptions, type DaqDevice, type DaqDeviceInfo, type ScanBlock, type ScanStarted } from './types';

export const LJM_LIBRARY: VendorLibrary = {
  name: 'LabJack LJM',
  candidates: {
    darwin: ['/usr/local/lib/libLabJackM.dylib', '/opt/homebrew/lib/libLabJackM.dylib'],
    linux: ['/usr/local/lib/libLabJackM.so'],
    win32: ['C:\\Windows\\System32\\LabJackM.dll'],
  },
  envVar: 'LABFLOW_LJM_LIBRARY',
  installFrom: "LabJack's website",
};

/** The LJM functions this driver calls, as C prototypes (LJM_ERROR_RETURN is int). */
export const LJM_PROTOS = {
  open: 'int LJM_Open(int DeviceType, int ConnectionType, const char *Identifier, int *Handle)',
  eReadNames: 'int LJM_eReadNames(int Handle, int NumFrames, const char **aNames, double *aValues, int *ErrorAddress)',
  eWriteNames: 'int LJM_eWriteNames(int Handle, int NumFrames, const char **aNames, const double *aValues, int *ErrorAddress)',
  namesToAddresses: 'int LJM_NamesToAddresses(int NumFrames, const char **aNames, int *aAddresses, int *aTypes)',
  eStreamStart: 'int LJM_eStreamStart(int Handle, int ScansPerRead, int NumAddresses, const int *aScanList, double *ScanRate)',
  eStreamRead: 'int LJM_eStreamRead(int Handle, double *aData, int *DeviceScanBacklog, int *LJMScanBacklog)',
  eStreamStop: 'int LJM_eStreamStop(int Handle)',
  close: 'int LJM_Close(int Handle)',
  errorToString: 'void LJM_ErrorToString(int ErrorCode, char *ErrorString)',
} as const;

/** LJM_dt* and LJM_ct* constants. */
export const LJM_DEVICE_TYPES = { ANY: 0, T4: 4, T7: 7, T8: 8 } as const;
export const LJM_CONNECTIONS = { ANY: 0, USB: 1, TCP: 2, ETHERNET: 3, WIFI: 4 } as const;
/** LJM_MAX_NAME_SIZE: the buffer LJM_ErrorToString writes into. */
const LJM_MAX_NAME_SIZE = 256;
const INITIAL_ERR_ADDRESS = -2;

/** LJM codes 200 to 399 are warnings; the call still did its work. */
export const isLjmOk = (code: number): boolean => code === 0 || (code >= 200 && code <= 399);

export interface LabJackOpenOptions {
  /** Serial number, IP address, device name, or '' (or "ANY") for the first device found. */
  identifier: string;
  deviceType?: keyof typeof LJM_DEVICE_TYPES;
  connection?: keyof typeof LJM_CONNECTIONS;
  /** Path to the LJM library file, to use instead of the standard install location. */
  library?: string;
  binding?: FfiBinding;
}

/** Opens a LabJack. Throws LibraryMissingError when LJM is not installed, DaqError otherwise. */
export async function openLabJack(opts: LabJackOpenOptions, signal: AbortSignal): Promise<DaqDevice> {
  const path = findLibrary(LJM_LIBRARY, { override: opts.library });
  const ljm = new Ljm(opts.binding ?? defaultBinding('The LabJack LJM library'), { path });
  const identifier = opts.identifier.trim() || 'ANY';
  const r = await ljm.call('open', [LJM_DEVICE_TYPES[opts.deviceType ?? 'ANY'], LJM_CONNECTIONS[opts.connection ?? 'ANY'], identifier,
    { $mem: 'i32', n: 1 }], signal);
  await ljm.check(r, 'LJM_Open', DAQ_ERR.open, identifier === 'ANY' ? ' No LabJack was found. Check the cable and that Kipling is closed.' : '');
  const handle = (r.outs[3] as number[])[0];
  const dev = new LabJackDevice(ljm, handle);
  await dev.identify(signal);
  return dev;
}

/** Thin LJM wrapper: calls by name and turns error codes into text with LJM_ErrorToString. */
export class Ljm {
  constructor(readonly binding: FfiBinding, readonly lib: FfiLibSpec) {}

  call(fn: keyof typeof LJM_PROTOS, args: FfiArg[], signal?: AbortSignal): Promise<FfiCallResult> {
    return this.binding.call(this.lib, LJM_PROTOS[fn], args, { signal });
  }

  /** LJM_ErrorToString for a code, or '' when that fails. */
  async errorText(code: number): Promise<string> {
    try {
      const r = await this.call('errorToString', [code, { $mem: 'char', n: LJM_MAX_NAME_SIZE }]);
      return String(r.outs[1] ?? '').trim();
    } catch {
      return '';
    }
  }

  /** Throws a DaqError naming the LJM error when the call's return code is an error. */
  async check(r: FfiCallResult, fn: string, code: number = DAQ_ERR.vendor, extra = ''): Promise<void> {
    const rc = Number(r.ret);
    if (isLjmOk(rc)) return;
    const text = await this.errorText(rc);
    throw new DaqError(code, `${fn} failed: LJM error ${rc}${text ? ` (${text})` : ''}.${extra}`);
  }
}

export class LabJackDevice implements DaqDevice {
  info: DaqDeviceInfo = { vendor: 'LabJack', model: 'LabJack', serial: '', simulated: false, resource: 'LabJack' };
  private readonly generation: number | undefined;
  private stream: { channels: string[]; perRead: number } | undefined;
  private closed = false;

  constructor(private readonly ljm: Ljm, private readonly handle: number) {
    this.generation = ljm.binding.generation();
  }

  /** Stops a stream a crashed earlier session may have left running, then reads the product id and serial. */
  async identify(signal: AbortSignal): Promise<void> {
    await this.ljm.call('eWriteNames', [this.handle, 1, ['STREAM_ENABLE'], { $mem: 'f64', n: 1, init: [0] }, { $mem: 'i32', n: 1 }], signal).catch(() => {});
    try {
      const v = await this.readNames(['PRODUCT_ID', 'SERIAL_NUMBER'], signal);
      const model = `T${Math.round(v[0])}`;
      const serial = String(Math.round(v[1]));
      this.info = { vendor: 'LabJack', model, serial, simulated: false, resource: `LabJack ${model} ${serial}` };
    } catch (e) {
      if (signal.aborted) throw e;
      /* keep the generic name: some firmware may not answer, and the device is still usable */
    }
  }

  private alive(): void {
    if (this.closed) throw new DaqError(DAQ_ERR.session, `${this.info.resource} is closed.`);
    if (this.ljm.binding.generation() !== this.generation) {
      throw new DaqError(DAQ_ERR.session, `The connection to ${this.info.resource} was lost because the native library host restarted. Open the device again.`);
    }
  }

  private async readNames(names: string[], signal: AbortSignal): Promise<number[]> {
    const r = await this.ljm.call('eReadNames', [this.handle, names.length, names, { $mem: 'f64', n: names.length }, { $mem: 'i32', n: 1, init: [INITIAL_ERR_ADDRESS] }], signal);
    await this.ljm.check(r, 'LJM_eReadNames', DAQ_ERR.vendor, errAt(r.outs[4]));
    return r.outs[3] as number[];
  }

  private async writeNames(names: string[], values: number[], signal: AbortSignal): Promise<void> {
    const r = await this.ljm.call('eWriteNames', [this.handle, names.length, names, { $mem: 'f64', n: names.length, init: values },
      { $mem: 'i32', n: 1, init: [INITIAL_ERR_ADDRESS] }], signal);
    await this.ljm.check(r, 'LJM_eWriteNames', DAQ_ERR.vendor, errAt(r.outs[4]));
  }

  private async setRange(channels: string[], range: unknown, signal: AbortSignal): Promise<void> {
    const v = Number(range ?? 0);
    if (!(v > 0)) return;
    const ains = channels.filter((c) => /^AIN\d+$/i.test(c));
    if (ains.length) await this.writeNames(ains.map((c) => `${c.toUpperCase()}_RANGE`), ains.map(() => v), signal);
  }

  async aiRead(channels: string[], opts: DaqAiOptions, signal: AbortSignal): Promise<number[]> {
    this.alive();
    await this.setRange(channels, opts.range, signal);
    return this.readNames(channels, signal);
  }

  async aoWrite(channels: string[], values: number[], _opts: unknown, signal: AbortSignal): Promise<void> {
    this.alive();
    await this.writeNames(channels, values, signal);
  }

  async diRead(lines: string[], signal: AbortSignal): Promise<number[]> {
    this.alive();
    return this.readNames(lines, signal);
  }

  async doWrite(lines: string[], values: number[], signal: AbortSignal): Promise<void> {
    this.alive();
    await this.writeNames(lines, values.map((v) => (v ? 1 : 0)), signal);
  }

  async scanStart(channels: string[], rate: number, scansPerRead: number, opts: DaqAiOptions, signal: AbortSignal): Promise<ScanStarted> {
    this.alive();
    if (this.stream) throw new DaqError(DAQ_ERR.scan, 'A scan is already running on this device. Stop it first.');
    await this.setRange(channels, opts.range, signal);
    const n = channels.length;
    const a = await this.ljm.call('namesToAddresses', [n, channels, { $mem: 'i32', n }, { $mem: 'i32', n }], signal);
    await this.ljm.check(a, 'LJM_NamesToAddresses', DAQ_ERR.input);
    const addresses = a.outs[2] as number[];
    const r = await this.ljm.call('eStreamStart', [this.handle, scansPerRead, n, { $mem: 'i32', n, init: addresses }, { $mem: 'f64', n: 1, init: [rate] }], signal);
    await this.ljm.check(r, 'LJM_eStreamStart', DAQ_ERR.scan);
    this.stream = { channels, perRead: scansPerRead };
    return { rate: (r.outs[4] as number[])[0], channels, scansPerRead };
  }

  async scanRead(signal: AbortSignal): Promise<ScanBlock> {
    this.alive();
    const s = this.stream;
    if (!s) throw new DaqError(DAQ_ERR.scan, 'No scan is running. Start one with Scan Start.');
    const n = s.channels.length;
    const r = await this.ljm.binding.call(this.ljm.lib, LJM_PROTOS.eStreamRead,
      [this.handle, { $mem: 'f64', n: n * s.perRead }, { $mem: 'i32', n: 1 }, { $mem: 'i32', n: 1 }], { signal, label: 'LJM_eStreamRead' });
    await this.ljm.check(r, 'LJM_eStreamRead', DAQ_ERR.scan);
    return { data: deinterleave(r.outs[1] as number[], n), backlog: (r.outs[2] as number[])[0] + (r.outs[3] as number[])[0] };
  }

  async scanStop(): Promise<void> {
    this.alive();
    if (!this.stream) return;
    this.stream = undefined;
    const r = await this.ljm.call('eStreamStop', [this.handle]);
    await this.ljm.check(r, 'LJM_eStreamStop', DAQ_ERR.scan);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    // A restarted host means the old process, and with it this handle and its stream, is already gone.
    if (this.ljm.binding.generation() !== this.generation) return;
    if (this.stream) {
      this.stream = undefined;
      await this.ljm.call('eStreamStop', [this.handle]).catch(() => {});
    }
    await this.ljm.call('close', [this.handle]).catch(() => {});
  }
}

/** " The error was at register address N." when LJM reported one. */
function errAt(out: unknown): string {
  const a = Array.isArray(out) ? Number(out[0]) : NaN;
  return a >= 0 ? ` The error was at register address ${a}.` : '';
}

/** Interleaved scans [s0c0, s0c1, s1c0, s1c1, ...] to one list per channel. */
export function deinterleave(flat: number[], channels: number): number[][] {
  const scans = Math.floor(flat.length / channels);
  return Array.from({ length: channels }, (_, c) => Array.from({ length: scans }, (_, s) => flat[s * channels + c]));
}

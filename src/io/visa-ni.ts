// Optional VISA backend. When a VISA library is installed (NI-VISA, Keysight IO Libraries Suite, R&S VISA, or any
// other vendor's), LabFlow opens through it the resources its own transports do not handle (GPIB0::5::INSTR,
// PXI..., VXI..., USB raw), and any resource when the user picks the VISA backend on the open node. The library is
// the user's own install, loaded at run time in the native host process (koffi); no vendor file ships with LabFlow
// and nothing is downloaded. Calls use only the VISA specification's C functions and attribute numbers.
import type { SerialSettings } from './contracts';
import { LibraryMissingError, defaultBinding, findLibrary, type FfiBinding, type FfiLibSpec, type VendorLibrary } from './ffi';
import { parseResource } from './resource';
import { normalizeSerialSettings } from './serial-ports';
import { ClosedError, TimeoutError, stripTermination, type Transport } from './transport';

/**
 * Where VISA libraries live. On Windows every vendor's VISA installs the shared visa64.dll in System32. On macOS
 * NI-VISA is VISA.framework and R&S VISA is RsVisa.framework; on Linux the file is libvisa.so (NI) or a vendor
 * library. LABFLOW_VISA names any other library file (LABFLOW_NI_VISA, the older name, still works).
 */
export const VISA_LIBRARY: VendorLibrary = {
  name: 'VISA',
  candidates: {
    win32: ['C:\\Windows\\System32\\visa64.dll'],
    darwin: ['/Library/Frameworks/VISA.framework/VISA', '/Library/Frameworks/RsVisa.framework/RsVisa'],
    linux: ['/usr/lib/x86_64-linux-gnu/libvisa.so', '/usr/lib64/libvisa.so', '/usr/lib/libvisa.so', '/usr/local/vxipnp/linux/lib64/libvisa.so',
      '/usr/lib/librsvisa.so', '/usr/lib64/librsvisa.so'],
  },
  envVar: 'LABFLOW_VISA',
  installFrom: 'your instrument or interface vendor',
};

// ViStatus is a signed 32-bit int, ViSession and ViUInt32 are 32 bits, and ViAttrState is 64 bits on 64-bit systems (VISA spec).
export const VISA_PROTOS = {
  viOpenDefaultRM: 'int32_t viOpenDefaultRM(uint32_t *vi)',
  viOpen: 'int32_t viOpen(uint32_t sesn, const char *name, uint32_t mode, uint32_t timeout, uint32_t *vi)',
  viWrite: 'int32_t viWrite(uint32_t vi, uint8_t *buf, uint32_t cnt, uint32_t *retCnt)',
  viRead: 'int32_t viRead(uint32_t vi, uint8_t *buf, uint32_t cnt, uint32_t *retCnt)',
  viSetAttribute: 'int32_t viSetAttribute(uint32_t vi, uint32_t attr, uint64_t state)',
  viClear: 'int32_t viClear(uint32_t vi)',
  viClose: 'int32_t viClose(uint32_t vi)',
  viStatusDesc: 'int32_t viStatusDesc(uint32_t vi, int32_t status, char *desc)',
} as const;

export const VI_SUCCESS = 0;
export const VI_SUCCESS_MAX_CNT = 0x3fff0006;
export const VI_ATTR_TMO_VALUE = 0x3fff001a;
export const VI_ATTR_TERMCHAR = 0x3fff0018;
export const VI_ATTR_TERMCHAR_EN = 0x3fff0038;
export const VI_ATTR_ASRL_BAUD = 0x3fff0021;
export const VI_ATTR_ASRL_DATA_BITS = 0x3fff0022;
export const VI_ATTR_ASRL_PARITY = 0x3fff0023;
export const VI_ATTR_ASRL_STOP_BITS = 0x3fff0024;
export const VI_ATTR_ASRL_FLOW_CNTRL = 0x3fff0025;
export const VI_ATTR_ASRL_END_IN = 0x3fff00b3;
export const VI_ASRL_END_TERMCHAR = 2;
const VI_ASRL_PARITY = { none: 0, odd: 1, even: 2, mark: 3, space: 4 } as const;
const VI_ASRL_STOP = { 1: 10, 1.5: 15, 2: 20 } as const;
const VI_ASRL_FLOW = { none: 0, 'xon-xoff': 1, 'rts-cts': 2 } as const;
/** VI_ERROR_TMO (0xBFFF0015) as the signed int32 the library returns. */
export const VI_ERROR_TMO = 0xbfff0015 | 0;
export const VI_ERROR_RSRC_NFOUND = 0xbfff0011 | 0;
const VI_NULL = 0;
const READ_CHUNK = 4096;
const MAX_READ_CHUNK = 1 << 20;
const DESC_SIZE = 256;

/** True for resource strings LabFlow's own transports cannot open (GPIB, PXI, VXI, USB raw), so a VISA library is needed. */
export function needsVisa(resource: string): boolean {
  const text = resource.trim();
  if (!text) return false;
  const r = parseResource(text);
  return 'error' in r || r.kind === 'visa';
}

export class VisaError extends Error {
  override name = 'VisaError';
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** One session on a VISA library, as a LabFlow Transport. */
export class VisaTransport implements Transport {
  private closed = false;
  private timeoutMs: number;

  constructor(private readonly f: FfiBinding, private readonly lib: FfiLibSpec, private readonly rm: number,
    private readonly vi: number, private readonly gen: number | undefined, readonly resource: string, timeoutMs: number) {
    this.timeoutMs = timeoutMs;
  }

  private live(): void {
    if (this.closed) throw new ClosedError();
    // Handles belong to the native host process that opened them; a restarted host has none.
    if (this.f.generation() !== this.gen) {
      this.closed = true;
      throw new ClosedError(`The VISA session to ${this.resource} was lost. Open it again.`);
    }
  }

  private async check(status: number, fn: string): Promise<void> {
    if (status >= VI_SUCCESS) return;
    if (status === VI_ERROR_TMO) throw new TimeoutError();
    throw new VisaError(`${fn} on ${this.resource} failed: ${await describe(this.f, this.lib, this.rm, status)}`, status);
  }

  /** Sets one attribute (viSetAttribute). */
  async setAttribute(attr: number, value: number, what = 'viSetAttribute'): Promise<void> {
    const r = await this.f.call(this.lib, VISA_PROTOS.viSetAttribute, [this.vi, attr, value], { label: 'viSetAttribute' });
    await this.check(r.ret as number, what);
  }

  /** Sets VI_ATTR_TMO_VALUE when it differs from the last value set. */
  async setTimeoutMs(ms: number): Promise<void> {
    if (ms === this.timeoutMs) return;
    await this.setAttribute(VI_ATTR_TMO_VALUE, Math.max(0, Math.round(ms)));
    this.timeoutMs = ms;
  }

  /** Serial line settings on an ASRL session, and the termination character that ends a read. */
  async configureSerial(baud: number, settings: SerialSettings, termination: string): Promise<void> {
    const s = normalizeSerialSettings(settings);
    await this.setAttribute(VI_ATTR_ASRL_BAUD, baud);
    await this.setAttribute(VI_ATTR_ASRL_DATA_BITS, s.dataBits);
    await this.setAttribute(VI_ATTR_ASRL_PARITY, VI_ASRL_PARITY[s.parity]);
    await this.setAttribute(VI_ATTR_ASRL_STOP_BITS, VI_ASRL_STOP[s.stopBits]);
    await this.setAttribute(VI_ATTR_ASRL_FLOW_CNTRL, VI_ASRL_FLOW[s.flowControl]);
    if (termination) {
      await this.setAttribute(VI_ATTR_TERMCHAR, termination.charCodeAt(termination.length - 1) & 0xff);
      await this.setAttribute(VI_ATTR_TERMCHAR_EN, 1);
      await this.setAttribute(VI_ATTR_ASRL_END_IN, VI_ASRL_END_TERMCHAR);
    }
  }

  async write(data: string): Promise<void> {
    this.live();
    const bytes = Buffer.from(data, 'latin1');
    if (bytes.length === 0) return;
    // Bytes go as uint8 memory, so a byte over 0x7F is sent as it is (a C string would be re-encoded as UTF-8).
    const r = await this.f.call(this.lib, VISA_PROTOS.viWrite, [this.vi, { $mem: 'u8', n: bytes.length, init: [...bytes] }, bytes.length, { $mem: 'u32', n: 1 }], { label: 'viWrite' });
    await this.check(r.ret as number, 'viWrite');
    const sent = (r.outs[3] as number[] | null)?.[0] ?? bytes.length;
    if (sent !== bytes.length) throw new VisaError(`viWrite on ${this.resource} sent ${sent} of ${bytes.length} bytes.`, r.ret as number);
  }

  private async readChunk(count: number): Promise<{ text: string; status: number }> {
    const r = await this.f.call(this.lib, VISA_PROTOS.viRead, [this.vi, { $mem: 'u8', n: count }, count, { $mem: 'u32', n: 1 }], { label: 'viRead' });
    const status = r.ret as number;
    await this.check(status, 'viRead');
    const got = (r.outs[3] as number[] | null)?.[0] ?? 0;
    return { text: Buffer.from(((r.outs[1] as number[] | null) ?? []).slice(0, got)).toString('latin1'), status };
  }

  async read(opts: { timeoutMs: number; termination: string }): Promise<string> {
    this.live();
    await this.setTimeoutMs(opts.timeoutMs);
    let text = '';
    for (;;) {
      const r = await this.readChunk(READ_CHUNK);
      text += r.text;
      // VI_SUCCESS_MAX_CNT: the buffer filled before the END or termination character, so more is waiting.
      if (r.status !== VI_SUCCESS_MAX_CNT) break;
    }
    return stripTermination(text, opts.termination);
  }

  /** Exactly `count` bytes, reading across END and termination characters until that many came. */
  async readBytes(count: number, opts: { timeoutMs: number }): Promise<string> {
    this.live();
    await this.setTimeoutMs(opts.timeoutMs);
    let text = '';
    while (text.length < count) {
      const r = await this.readChunk(Math.min(count - text.length, MAX_READ_CHUNK));
      text += r.text;
    }
    return text;
  }

  async clear(): Promise<void> {
    this.live();
    const r = await this.f.call(this.lib, VISA_PROTOS.viClear, [this.vi], { label: 'viClear' });
    await this.check(r.ret as number, 'viClear');
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.f.generation() !== this.gen) return;
    await this.f.call(this.lib, VISA_PROTOS.viClose, [this.vi], { label: 'viClose' }).catch(() => undefined);
    await this.f.call(this.lib, VISA_PROTOS.viClose, [this.rm], { label: 'viClose' }).catch(() => undefined);
  }
}

async function describe(f: FfiBinding, lib: FfiLibSpec, vi: number, status: number): Promise<string> {
  try {
    const r = await f.call(lib, VISA_PROTOS.viStatusDesc, [vi, status, { $mem: 'char', n: DESC_SIZE }], { label: 'viStatusDesc' });
    const text = String(r.outs[2] ?? '').replace(/\0.*$/s, '').trim();
    if (text) return text;
  } catch { /* fall through */ }
  return `VISA status 0x${(status >>> 0).toString(16).toUpperCase()}`;
}

export interface OpenVisaDeps {
  platform?: NodeJS.Platform;
  binding?: FfiBinding;
  /** For tests; the real lookup is findVisaLibrary(). */
  libraryPath?: string;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
}

export interface OpenVisaOptions {
  timeoutMs: number;
  /** Ends serial reads (VI_ATTR_TERMCHAR). Default '\n'. */
  termination?: string;
  /** For ASRL resources: baud rate and line settings. */
  baud?: number;
  serial?: SerialSettings;
}

/** The message for a resource that needs a VISA library when none is installed. */
export function visaMissingMessage(resource: string): string {
  return `${resource} needs a VISA library, and none is installed on this computer. Install the VISA library from your instrument `
    + 'or interface vendor (LabFlow uses whichever one is installed), or set LABFLOW_VISA to the library file, then open it again.';
}

/** The VISA library file on this computer, or a LibraryMissingError that says a VISA library is needed for `resource`. */
export function findVisaLibrary(resource: string, deps: Pick<OpenVisaDeps, 'platform' | 'env' | 'exists'> = {}): string {
  const env = deps.env ?? process.env;
  try {
    return findLibrary(VISA_LIBRARY, { platform: deps.platform, exists: deps.exists,
      env: { ...env, LABFLOW_VISA: env.LABFLOW_VISA?.trim() || env.LABFLOW_NI_VISA } });
  } catch (e) {
    if (e instanceof LibraryMissingError) throw new LibraryMissingError(visaMissingMessage(resource));
    throw e;
  }
}

/** True when a VISA library is installed (so a failed native open can be retried through it). */
export function visaInstalled(deps: Pick<OpenVisaDeps, 'platform' | 'env' | 'exists'> = {}): boolean {
  try {
    findVisaLibrary('', deps);
    return true;
  } catch {
    return false;
  }
}

/** Opens `resource` through the installed VISA library, or fails with visaMissingMessage when there is none. */
export async function openVisa(resource: string, opts: OpenVisaOptions, deps: OpenVisaDeps = {}): Promise<VisaTransport> {
  const name = resource.trim();
  const lib: FfiLibSpec = { path: deps.libraryPath ?? findVisaLibrary(name, deps) };
  const f = deps.binding ?? defaultBinding('The VISA library');
  const rmRes = await f.call(lib, VISA_PROTOS.viOpenDefaultRM, [{ $mem: 'u32', n: 1 }], { label: 'viOpenDefaultRM' });
  if ((rmRes.ret as number) < VI_SUCCESS) {
    throw new VisaError(`The VISA library could not start (status 0x${((rmRes.ret as number) >>> 0).toString(16).toUpperCase()}).`, rmRes.ret as number);
  }
  const rm = (rmRes.outs[0] as number[])[0];
  const timeout = Math.max(0, Math.round(opts.timeoutMs));
  const o = await f.call(lib, VISA_PROTOS.viOpen, [rm, name, VI_NULL, timeout, { $mem: 'u32', n: 1 }], { label: 'viOpen' });
  const status = o.ret as number;
  if (status < VI_SUCCESS) {
    const why = status === VI_ERROR_RSRC_NFOUND ? 'the VISA library does not see that instrument' : await describe(f, lib, rm, status);
    await f.call(lib, VISA_PROTOS.viClose, [rm], { label: 'viClose' }).catch(() => undefined);
    throw new VisaError(`Could not open ${name}: ${why}.`, status);
  }
  const vi = (o.outs[4] as number[])[0];
  const t = new VisaTransport(f, lib, rm, vi, f.generation(), name, -1);
  try {
    // A fresh session's timeout is the VISA default (2 s); set ours so the first read waits as long as asked.
    await t.setTimeoutMs(timeout);
    if (/^ASRL/i.test(name)) await t.configureSerial(opts.baud ?? 9600, opts.serial ?? {}, opts.termination ?? '\n');
  } catch (e) {
    await t.close();
    throw e;
  }
  return t;
}

/**
 * Opens with LabFlow's own transport and, when that fails on Windows and a VISA library is installed, through
 * VISA instead (USB instruments that Windows bound to the vendor's or the VISA driver are invisible to libusb).
 */
export async function withVisaFallback(primary: () => Promise<Transport>, resource: string, opts: OpenVisaOptions,
  deps: { platform?: NodeJS.Platform; installed?: () => boolean; open?: typeof openVisa } = {}): Promise<Transport> {
  try {
    return await primary();
  } catch (e) {
    const platform = deps.platform ?? process.platform;
    if (platform !== 'win32' || !(deps.installed ?? (() => visaInstalled()))()) throw e;
    const first = e instanceof Error ? e.message : String(e);
    try {
      return await (deps.open ?? openVisa)(resource, opts);
    } catch (v) {
      throw new Error(`${first} The VISA library could not open it either: ${v instanceof Error ? v.message : String(v)}`);
    }
  }
}

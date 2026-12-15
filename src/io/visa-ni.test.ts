import { describe, expect, it } from 'vitest';
import type { FfiArg, FfiBinding, FfiCallResult, FfiLibSpec } from './ffi';
import { ClosedError, TimeoutError } from './transport';
import {
  VISA_LIBRARY, VI_ATTR_ASRL_BAUD, VI_ATTR_ASRL_DATA_BITS, VI_ATTR_ASRL_END_IN, VI_ATTR_ASRL_FLOW_CNTRL, VI_ATTR_ASRL_PARITY,
  VI_ATTR_ASRL_STOP_BITS, VI_ATTR_TERMCHAR, VI_ATTR_TERMCHAR_EN, VI_ATTR_TMO_VALUE, VI_ERROR_RSRC_NFOUND, VI_ERROR_TMO,
  VI_SUCCESS_MAX_CNT, VISA_PROTOS, findVisaLibrary, needsVisa, openVisa, visaInstalled, withVisaFallback,
} from './visa-ni';
import { LibraryMissingError } from './ffi';

const writtenText = (args: FfiArg[]) => Buffer.from((args[1] as { init: number[] }).init).toString('latin1');

type Call = { fn: string; args: FfiArg[]; lib: string };
const fnOf = (proto: string) => /(vi[A-Za-z]+)\(/.exec(proto)![1];

/** A fake visa64.dll: one instrument at GPIB0::5::INSTR that answers *IDN? in two chunks. */
function fakeVisa(o: { readStatus?: number[]; openStatus?: number } = {}) {
  const calls: Call[] = [];
  let gen: number | undefined = 1;
  let pending = '';
  const readStatus = [...(o.readStatus ?? [])];
  const binding: FfiBinding & { calls: Call[]; restart(): void } = {
    calls,
    restart: () => { gen = 2; },
    generation: () => gen,
    readKept: async () => [],
    freeKept: async () => undefined,
    async call(lib: FfiLibSpec, proto: string, args: FfiArg[]): Promise<FfiCallResult> {
      const fn = fnOf(proto);
      expect(proto).toBe(VISA_PROTOS[fn as keyof typeof VISA_PROTOS]);
      calls.push({ fn, args, lib: lib.path });
      const outs: unknown[] = args.map(() => null);
      switch (fn) {
        case 'viOpenDefaultRM': outs[0] = [100]; return { ret: 0, outs };
        case 'viOpen':
          if (o.openStatus !== undefined) return { ret: o.openStatus, outs };
          outs[4] = [7];
          return { ret: ['GPIB0::5::INSTR', 'ASRL3::INSTR'].includes(args[1] as string) ? 0 : VI_ERROR_RSRC_NFOUND, outs };
        case 'viWrite': {
          const text = writtenText(args);
          if (text === '*IDN?\n') pending = 'NI,FAKE-GPIB,0,1.0\n';
          if (text === 'CURV?\n') pending = '#14\x00\x0a\xff\x80\n';
          outs[3] = [args[2]];
          return { ret: 0, outs };
        }
        case 'viRead': {
          const status = readStatus.shift();
          if (status === VI_ERROR_TMO) return { ret: status, outs };
          const n = status === VI_SUCCESS_MAX_CNT ? 6 : Math.min(pending.length, args[2] as number);
          const chunk = pending.slice(0, n);
          pending = pending.slice(n);
          outs[1] = [...Buffer.from(chunk, 'latin1')];
          outs[3] = [chunk.length];
          return { ret: status ?? 0, outs };
        }
        case 'viStatusDesc': outs[2] = 'VI_ERROR_RSRC_NFOUND: Insufficient location information.\0'; return { ret: 0, outs };
        default: return { ret: 0, outs };
      }
    },
  };
  return binding;
}

describe('VISA backend', () => {
  it('is needed for GPIB, PXI, VXI and USB raw, not for resources LabFlow opens itself', () => {
    expect(needsVisa('GPIB0::5::INSTR')).toBe(true);
    expect(needsVisa('PXI0::3-0::INSTR')).toBe(true);
    expect(needsVisa('VXI0::1::INSTR')).toBe(true);
    expect(needsVisa('USB0::0x1234::0x5678::SN1::RAW')).toBe(true);
    expect(needsVisa('TCPIP0::10.0.0.5::5025::SOCKET')).toBe(false);
    expect(needsVisa('COM3')).toBe(false);
    expect(needsVisa('SIM::DMM')).toBe(false);
    expect(needsVisa('')).toBe(false);
  });

  it('with no VISA library installed, a GPIB resource says a VISA library is needed, on every system, and loads nothing', async () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const f = fakeVisa();
      const p = openVisa('GPIB0::5::INSTR', { timeoutMs: 1000 }, { platform, binding: f, env: {}, exists: () => false });
      await expect(p).rejects.toBeInstanceOf(LibraryMissingError);
      await expect(openVisa('GPIB0::5::INSTR', { timeoutMs: 1000 }, { platform, binding: f, env: {}, exists: () => false }))
        .rejects.toThrow('GPIB0::5::INSTR needs a VISA library, and none is installed on this computer. Install the VISA library from your instrument or interface vendor');
      expect(f.calls).toEqual([]);
    }
    expect(visaInstalled({ platform: 'darwin', env: {}, exists: () => false })).toBe(false);
  });

  it('finds any vendor\'s VISA: visa64.dll on Windows, VISA.framework or RsVisa.framework on the Mac, libvisa.so on Linux, or LABFLOW_VISA', () => {
    const only = (path: string) => (p: string) => p === path;
    expect(findVisaLibrary('x', { platform: 'win32', env: {}, exists: only('C:\\Windows\\System32\\visa64.dll') })).toBe('C:\\Windows\\System32\\visa64.dll');
    expect(findVisaLibrary('x', { platform: 'darwin', env: {}, exists: only('/Library/Frameworks/VISA.framework/VISA') })).toBe('/Library/Frameworks/VISA.framework/VISA');
    expect(findVisaLibrary('x', { platform: 'darwin', env: {}, exists: only('/Library/Frameworks/RsVisa.framework/RsVisa') })).toBe('/Library/Frameworks/RsVisa.framework/RsVisa');
    expect(findVisaLibrary('x', { platform: 'linux', env: {}, exists: only('/usr/lib/x86_64-linux-gnu/libvisa.so') })).toBe('/usr/lib/x86_64-linux-gnu/libvisa.so');
    expect(findVisaLibrary('x', { platform: 'win32', env: { LABFLOW_VISA: 'D:\\kt.dll' }, exists: () => true })).toBe('D:\\kt.dll');
    expect(findVisaLibrary('x', { platform: 'win32', env: { LABFLOW_NI_VISA: 'D:\\v.dll' }, exists: () => true })).toBe('D:\\v.dll');
    expect(VISA_LIBRARY.candidates.darwin?.length).toBeGreaterThan(0);
  });

  it('opens on the Mac too when a VISA framework is there', async () => {
    const f = fakeVisa();
    const t = await openVisa('GPIB0::5::INSTR', { timeoutMs: 1000 }, { platform: 'darwin', binding: f, env: {}, exists: (p) => p === '/Library/Frameworks/VISA.framework/VISA' });
    await t.close();
    expect(f.calls[0]).toMatchObject({ fn: 'viOpenDefaultRM', lib: '/Library/Frameworks/VISA.framework/VISA' });
  });

  it('writes bytes over 0x7F unchanged and reads exactly N bytes across END', async () => {
    const f = fakeVisa();
    const t = await openVisa('GPIB0::5::INSTR', { timeoutMs: 1000 }, { platform: 'win32', binding: f, libraryPath: 'v.dll' });
    await t.write('\xff\x80\x00A');
    const w = f.calls.find((c) => c.fn === 'viWrite')!;
    expect((w.args[1] as { $mem: string; init: number[] })).toMatchObject({ $mem: 'u8', init: [0xff, 0x80, 0x00, 0x41] });
    expect(w.args[2]).toBe(4);
    await t.write('CURV?\n');
    expect(await t.readBytes(2, { timeoutMs: 1000 })).toBe('#1');
    expect(Buffer.from(await t.readBytes(6, { timeoutMs: 1000 }), 'latin1')).toEqual(Buffer.from([0x34, 0x00, 0x0a, 0xff, 0x80, 0x0a]));
    await t.close();
  });

  it('an ASRL session gets the serial line settings and termination character as VISA attributes', async () => {
    const f = fakeVisa();
    const t = await openVisa('ASRL3::INSTR', { timeoutMs: 800, termination: '\r', baud: 19200, serial: { dataBits: 7, parity: 'even', stopBits: 2, flowControl: 'rts-cts' } },
      { platform: 'win32', binding: f, libraryPath: 'v.dll' });
    await t.close();
    const attrs = f.calls.filter((c) => c.fn === 'viSetAttribute').map((c) => [c.args[1], c.args[2]]);
    expect(attrs).toEqual([
      [VI_ATTR_TMO_VALUE, 800], [VI_ATTR_ASRL_BAUD, 19200], [VI_ATTR_ASRL_DATA_BITS, 7], [VI_ATTR_ASRL_PARITY, 2], [VI_ATTR_ASRL_STOP_BITS, 20],
      [VI_ATTR_ASRL_FLOW_CNTRL, 2], [VI_ATTR_TERMCHAR, 0x0d], [VI_ATTR_TERMCHAR_EN, 1], [VI_ATTR_ASRL_END_IN, 2],
    ]);
  });

  it('falls back to VISA on Windows when the native open fails and a VISA library is there, and only then', async () => {
    const fail = () => Promise.reject(new Error('libusb cannot open it.'));
    const visa = { write: async () => {}, read: async () => '', clear: async () => {}, close: async () => {} };
    const open = async () => visa as never;
    await expect(withVisaFallback(fail, 'USB0::1::2::S::INSTR', { timeoutMs: 1 }, { platform: 'win32', installed: () => true, open })).resolves.toBe(visa);
    await expect(withVisaFallback(fail, 'USB0::1::2::S::INSTR', { timeoutMs: 1 }, { platform: 'win32', installed: () => false, open })).rejects.toThrow('libusb cannot open it.');
    await expect(withVisaFallback(fail, 'USB0::1::2::S::INSTR', { timeoutMs: 1 }, { platform: 'darwin', installed: () => true, open })).rejects.toThrow('libusb cannot open it.');
    await expect(withVisaFallback(fail, 'USB0::1::2::S::INSTR', { timeoutMs: 1 }, { platform: 'win32', installed: () => true, open: () => Promise.reject(new Error('VI_ERROR_RSRC_NFOUND')) }))
      .rejects.toThrow('libusb cannot open it. The VISA library could not open it either: VI_ERROR_RSRC_NFOUND');
  });

  it('opens, sets the timeout, writes, reads a reply that spans two viRead calls, clears and closes', async () => {
    const f = fakeVisa({ readStatus: [VI_SUCCESS_MAX_CNT, 0] });
    const t = await openVisa(' GPIB0::5::INSTR ', { timeoutMs: 1500 }, { platform: 'win32', binding: f, libraryPath: 'C:\\visa64.dll' });
    await t.write('*IDN?\n');
    expect(await t.read({ timeoutMs: 1500, termination: '\n' })).toBe('NI,FAKE-GPIB,0,1.0');
    await t.clear();
    await t.close();
    await t.close();
    expect(f.calls.map((c) => c.fn)).toEqual(['viOpenDefaultRM', 'viOpen', 'viSetAttribute', 'viWrite', 'viRead', 'viRead', 'viClear', 'viClose', 'viClose']);
    expect(f.calls[1].args.slice(0, 4)).toEqual([100, 'GPIB0::5::INSTR', 0, 1500]);
    expect(f.calls[2].args).toEqual([7, VI_ATTR_TMO_VALUE, 1500]);
    expect([f.calls[3].args[0], writtenText(f.calls[3].args), f.calls[3].args[2]]).toEqual([7, '*IDN?\n', 6]);
    expect(f.calls.slice(-2).map((c) => c.args[0])).toEqual([7, 100]);
    expect(new Set(f.calls.map((c) => c.lib))).toEqual(new Set(['C:\\visa64.dll']));
    await expect(t.write('x')).rejects.toBeInstanceOf(ClosedError);
  });

  it('sets the timeout again only when a read asks for a different one, and maps VI_ERROR_TMO to a timeout', async () => {
    const f = fakeVisa({ readStatus: [VI_ERROR_TMO] });
    const t = await openVisa('GPIB0::5::INSTR', { timeoutMs: 1000 }, { platform: 'win32', binding: f, libraryPath: 'v.dll' });
    await expect(t.read({ timeoutMs: 250, termination: '\n' })).rejects.toBeInstanceOf(TimeoutError);
    expect(f.calls.filter((c) => c.fn === 'viSetAttribute').map((c) => c.args[2])).toEqual([1000, 250]);
  });

  it('a resource NI-VISA does not see is a clear error, and the resource manager is closed', async () => {
    const f = fakeVisa();
    await expect(openVisa('GPIB0::9::INSTR', { timeoutMs: 1000 }, { platform: 'win32', binding: f, libraryPath: 'v.dll' }))
      .rejects.toThrow('Could not open GPIB0::9::INSTR: the VISA library does not see that instrument.');
    expect(f.calls.map((c) => c.fn)).toEqual(['viOpenDefaultRM', 'viOpen', 'viClose']);
  });

  it('other open errors carry the VISA status text', async () => {
    const f = fakeVisa({ openStatus: 0xbfff0072 | 0 });
    await expect(openVisa('GPIB0::5::INSTR', { timeoutMs: 1000 }, { platform: 'win32', binding: f, libraryPath: 'v.dll' }))
      .rejects.toThrow(/Insufficient location information/);
  });

  it('a session from a native host that restarted is closed, not reused', async () => {
    const f = fakeVisa();
    const t = await openVisa('GPIB0::5::INSTR', { timeoutMs: 1000 }, { platform: 'win32', binding: f, libraryPath: 'v.dll' });
    f.restart();
    await expect(t.write('*IDN?\n')).rejects.toThrow('The VISA session to GPIB0::5::INSTR was lost. Open it again.');
    await t.close();
    expect(f.calls.filter((c) => c.fn === 'viClose')).toEqual([]);
  });
});

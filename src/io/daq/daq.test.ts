// The DAQ packs against fake bindings (plain JS fakes of LJM). No hardware, no vendor library.
import { afterEach, describe, expect, it } from 'vitest';
import { realClock, NodeRegistry, parseConfig, type NodeContext, type NodeDef } from '../../engine/registry';
import { makeCtx } from '../../engine/nodes/test-helpers';
import { sessionsOf } from '../../engine/nodes/session-log';
import { loadPacks, registerBundledPack, PackHost } from '../../engine/packs';
import { bundledPacks } from '../../engine/packs/bundled';
import { findLibrary, notInstalledMessage, useFfi, LibraryMissingError } from '../ffi';
import { FakeLjmBinding } from './fake-bindings';
import { LJM_LIBRARY, deinterleave } from './labjack';
import { ULDAQ_LIBRARY } from './mcc';
import { daqSessions } from './sessions';
import { channelList, valueList } from './nodes';
import { resolve } from 'node:path';

const PACKS = resolve(__dirname, '../../../packs');
const KINDS = ['open', 'aiRead', 'aoWrite', 'diRead', 'doWrite', 'scanStart', 'scanRead', 'scanStop', 'close'];

let registry: NodeRegistry | undefined;
function reg(): NodeRegistry {
  if (!registry) {
    registry = new NodeRegistry();
    for (const b of bundledPacks()) registerBundledPack(b.manifest, b.definition, registry);
  }
  return registry;
}

let runSeq = 0;
function runCtx(over: Partial<NodeContext> = {}): { ctx: NodeContext; end(): void } {
  const ac = new AbortController();
  const ctx = makeCtx({ signal: ac.signal, clock: realClock, runId: `daq-test-${++runSeq}`, ...over });
  return { ctx, end: () => ac.abort(new DOMException('The run ended.', 'AbortError')) };
}

async function node(kind: string, inputs: Record<string, unknown>, ctx: NodeContext, config: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const def = reg().get(kind) as NodeDef<any>;
  if (!def) throw new Error(`no ${kind}`);
  const c = parseConfig(def, config);
  if (!c.ok) throw new Error(c.error);
  return def.evaluate(inputs, ctx, c.config);
}

let fake: FakeLjmBinding;
function withFakeLjm(): FakeLjmBinding {
  fake = new FakeLjmBinding();
  // The standard install path on every OS, so the fake library is found on the Mac, Linux and Windows runners.
  const standard = Object.values(LJM_LIBRARY.candidates).map((c) => c?.[0]);
  useFfi({ binding: () => fake, exists: (p) => standard.includes(p) });
  return fake;
}
afterEach(() => useFfi(null));

describe('DAQ packs', () => {
  it('both packs register their nine namespaced nodes as instrument nodes', () => {
    for (const pack of ['daq-labjack', 'daq-mcc']) {
      for (const k of KINDS) {
        const def = reg().get(`${pack}/${k}`);
        expect(def, `${pack}/${k}`).toBeDefined();
        expect(def!.effects).toBe('instrument');
        expect(def!.category).toBe('Instruments');
        expect(reg().packOf(`${pack}/${k}`)).toBe(pack);
      }
    }
  });

  it('loads from the packs folder with loadPacks too', async () => {
    const r2 = new NodeRegistry();
    const r = await loadPacks([resolve(PACKS, 'daq-labjack'), resolve(PACKS, 'daq-mcc')], r2);
    expect(r.failed).toEqual([]);
    expect(r.loaded.map((m) => m.id)).toEqual(['daq-labjack', 'daq-mcc']);
    expect(r2.get('daq-mcc/scanRead')).toBeDefined();
  });

  it('PackHost lists the bundled packs and can disable one', async () => {
    const host = new PackHost(bundledPacks());
    await host.reload({ dirs: [], disabled: ['daq-mcc'] });
    const rows = host.packs();
    expect(rows.find((p) => p.id === 'daq-labjack')?.status).toBe('loaded');
    expect(rows.find((p) => p.id === 'daq-mcc')?.status).toBe('disabled');
    expect(host.registry.get('daq-mcc/open')).toBeUndefined();
    expect(host.registry.get('daq-labjack/open')).toBeDefined();
  });

  it('missing library message', async () => {
    expect(notInstalledMessage(LJM_LIBRARY)).toBe("LabJack LJM is not installed. Install it from LabJack's website, then restart LabFlow.");
    expect(notInstalledMessage(ULDAQ_LIBRARY)).toBe("MCC uldaq is not installed. Install it from MCC's website, then restart LabFlow.");
    expect(() => findLibrary(LJM_LIBRARY, { exists: () => false, env: {} })).toThrow(LibraryMissingError);
    useFfi({ exists: () => false });
    for (const [pack, msg] of [['daq-labjack', notInstalledMessage(LJM_LIBRARY)], ['daq-mcc', notInstalledMessage(ULDAQ_LIBRARY)]]) {
      const { ctx, end } = runCtx();
      const r = await node(`${pack}/open`, { device: '' }, ctx);
      end();
      expect(r.errOut).toEqual({ status: true, code: 5801, source: msg });
      expect(r.session).toBe('');
    }
  });

  it('finds the library at the standard path, the env override, or the configured path', () => {
    const at = (...ok: string[]) => (p: string) => ok.includes(p);
    expect(findLibrary(LJM_LIBRARY, { platform: 'darwin', env: {}, exists: at('/usr/local/lib/libLabJackM.dylib') })).toBe('/usr/local/lib/libLabJackM.dylib');
    expect(findLibrary(LJM_LIBRARY, { platform: 'darwin', env: { LABFLOW_LJM_LIBRARY: '/x/libLabJackM.dylib' }, exists: at('/x/libLabJackM.dylib') })).toBe('/x/libLabJackM.dylib');
    expect(() => findLibrary(LJM_LIBRARY, { override: '/nope.dylib', exists: () => false }))
      .toThrow('The LabJack LJM library file /nope.dylib was not found.');
  });

  it('aiRead maps LJM error 1227 to its text', async () => {
    const f = withFakeLjm();
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', { device: '' }, ctx);
    expect(o.errOut.status).toBe(false);
    expect(o.model).toBe('T7');
    expect(o.serial).toBe('470012345');
    f.readError = 1227;
    const r = await node('daq-labjack/aiRead', { session: o.session, channels: 'AIN0, AIN1' }, ctx);
    expect(r.errOut).toEqual({ status: true, code: 5803, source: 'LJM_eReadNames failed: LJM error 1227 (LJME_DEVICE_NOT_FOUND). The error was at register address 0.' });
    expect(r.session).toBe(o.session);
    expect(f.calls.at(-1)).toMatchObject({ fn: 'LJM_ErrorToString', args: [1227, { $mem: 'char', n: 256 }] });
    end();
  });

  it('aiRead reads named channels in one eReadNames call and sets the range first', async () => {
    const f = withFakeLjm();
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', { device: '470012345' }, ctx, { deviceType: 'T7', connection: 'USB' });
    expect(f.calls[0].args.slice(0, 3)).toEqual([7, 1, '470012345']);
    const r = await node('daq-labjack/aiRead', { session: o.session, channels: ['AIN0', 'AIN1'] }, ctx, { range: 10 });
    expect(r.errOut.status).toBe(false);
    expect(r.values).toEqual([1.25, -0.5]);
    expect(r.value).toBe(1.25);
    expect(f.regs.get('AIN0_RANGE')).toBe(10);
    const reads = f.calls.filter((c) => c.fn === 'LJM_eReadNames');
    expect(reads.at(-1)!.args.slice(0, 3)).toEqual([1, 2, ['AIN0', 'AIN1']]);
    end();
  });

  it('scanRead returns one waveform per channel with dt = 1/rate', async () => {
    withFakeLjm();
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', {}, ctx);
    const s = await node('daq-labjack/scanStart', { session: o.session, channels: 'AIN0, AIN2', rate: 3000, buffer: 5 }, ctx);
    expect(s.errOut.status).toBe(false);
    const actual = FakeLjmBinding.actualRate(3000);
    expect(s.rate).toBe(actual);
    expect(actual).not.toBe(3000);
    const a = await node('daq-labjack/scanRead', { session: o.session }, ctx);
    expect(a.errOut.status).toBe(false);
    expect(a.waveforms).toHaveLength(2);
    for (const w of a.waveforms) expect(w.dt).toBe(1 / actual);
    expect(a.waveforms[0].y).toEqual([0, 1, 2, 3, 4]);
    expect(a.waveforms[1].y).toEqual([1000, 1001, 1002, 1003, 1004]);
    expect(a.backlog).toBe(7);
    const b = await node('daq-labjack/scanRead', { session: o.session }, ctx);
    expect(b.waveforms[0].y).toEqual([5, 6, 7, 8, 9]);
    expect(b.waveforms[0].t0 - a.waveforms[0].t0).toBeCloseTo((5 / actual) * 1000, 3);
    expect((await node('daq-labjack/scanStop', { session: o.session }, ctx)).errOut.status).toBe(false);
    const after = await node('daq-labjack/scanRead', { session: o.session }, ctx);
    expect(after.errOut).toMatchObject({ status: true, code: 5805, source: 'No scan is running. Start one with Scan Start.' });
    end();
  });

  it('writes analog and digital outputs and closes the device', async () => {
    const f = withFakeLjm();
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', {}, ctx);
    expect((await node('daq-labjack/aoWrite', { session: o.session, channels: 'DAC0, DAC1', values: 2.5 }, ctx)).errOut.status).toBe(false);
    expect(f.regs.get('DAC0')).toBe(2.5);
    expect(f.regs.get('DAC1')).toBe(2.5);
    expect((await node('daq-labjack/doWrite', { session: o.session, lines: 'FIO1', values: [true] }, ctx)).errOut.status).toBe(false);
    expect(f.regs.get('FIO1')).toBe(1);
    expect((await node('daq-labjack/diRead', { session: o.session, lines: 'FIO0' }, ctx)).values).toEqual([1]);
    const bad = await node('daq-labjack/aoWrite', { session: o.session, channels: 'DAC0, DAC1', values: [1, 2, 3] }, ctx);
    expect(bad.errOut).toMatchObject({ code: 5806, source: '2 channels need 2 values, but 3 were given.' });
    const c = await node('daq-labjack/close', { session: o.session }, ctx);
    expect(c.errOut.status).toBe(false);
    expect(f.calls.at(-1)!.fn).toBe('LJM_Close');
    const again = await node('daq-labjack/aiRead', { session: o.session, channels: 'AIN0' }, ctx);
    expect(again.errOut).toMatchObject({ code: 5804, source: `DAQ session ${o.session} is closed or unknown.` });
    end();
  });

  it('closes every device a run opened when the run ends, stopping a running stream', async () => {
    const f = withFakeLjm();
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', {}, ctx);
    await node('daq-labjack/scanStart', { session: o.session, channels: 'AIN0', rate: 100, buffer: 10 }, ctx);
    expect(daqSessions.open()).toContain(o.session);
    end();
    await new Promise((r) => setTimeout(r, 10));
    expect(daqSessions.open()).not.toContain(o.session);
    expect(f.calls.slice(-2).map((c) => c.fn)).toEqual(['LJM_eStreamStop', 'LJM_Close']);
  });

  it('a lost native host makes the session say so instead of calling with a dead handle', async () => {
    const f = withFakeLjm();
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', {}, ctx);
    f.gen = 2;
    const r = await node('daq-labjack/aiRead', { session: o.session, channels: 'AIN0' }, ctx);
    expect(r.errOut).toMatchObject({ code: 5804 });
    expect(r.errOut.source).toMatch(/native library host restarted\. Open the device again\.$/);
    end();
  });

  it('refuses a session from another pack and a missing session', async () => {
    const { ctx, end } = runCtx();
    const o = await node('daq-mcc/open', { device: 'SIM' }, ctx);
    const r = await node('daq-labjack/aiRead', { session: o.session, channels: 'AIN0' }, ctx);
    expect(r.errOut).toMatchObject({ code: 5804, source: `Session ${o.session} is not a daq-labjack device session.` });
    const none = await node('daq-labjack/aiRead', { channels: 'AIN0' }, ctx);
    expect(none.errOut).toMatchObject({ code: 5804, source: 'No open DAQ device. Wire the session from Open.' });
    end();
  });

  it('SIM device: reads back outputs, scans a sine, and is labelled simulated', async () => {
    for (const [pack, ai, ao] of [['daq-labjack', 'AIN0', 'DAC0'], ['daq-mcc', '0', '0']]) {
      const { ctx, end } = runCtx();
      const o = await node(`${pack}/open`, { device: 'sim' }, ctx);
      expect(o).toMatchObject({ simulated: true, serial: 'SIM' });
      expect(sessionsOf(ctx.runId)[0]).toMatchObject({ simulated: true });
      expect((await node(`${pack}/aiRead`, { session: o.session, channels: `${ai}` }, ctx)).values).toEqual([0.1]);
      await node(`${pack}/aoWrite`, { session: o.session, channels: ao, values: 1.5 }, ctx);
      expect((await node(`${pack}/aiRead`, { session: o.session, channels: ai }, ctx)).values).toEqual([1.5]);
      await node(`${pack}/scanStart`, { session: o.session, channels: [ai], rate: 1000, buffer: 4 }, ctx);
      const s = await node(`${pack}/scanRead`, { session: o.session }, ctx);
      expect(s.waveforms[0].dt).toBe(0.001);
      expect(s.waveforms[0].y.map((v: number) => +v.toFixed(6))).toEqual([0, 0.062791, 0.125333, 0.187381]);
      end();
    }
  });

  it('abort during a scan read settles at once', async () => {
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', { device: 'SIM' }, ctx);
    await node('daq-labjack/scanStart', { session: o.session, channels: 'AIN0', rate: 1, buffer: 10 }, ctx);
    const t = Date.now();
    const p = node('daq-labjack/scanRead', { session: o.session }, ctx);
    setTimeout(end, 20);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t).toBeLessThan(500);
  });

  it('parses channel and value inputs', () => {
    expect(channelList('AIN0, AIN1;AIN2  AIN3')).toEqual(['AIN0', 'AIN1', 'AIN2', 'AIN3']);
    expect(channelList([0, 1])).toEqual(['0', '1']);
    expect(() => channelList(' ')).toThrow('Name at least one channel.');
    expect(() => channelList({})).toThrow(/Give channel names as text/);
    expect(valueList(3, 2)).toEqual([3, 3]);
    expect(valueList([true, false], 2)).toEqual([1, 0]);
    expect(() => valueList(['x'], 1)).toThrow('Give the values as a number or a list of numbers.');
    expect(deinterleave([1, 10, 2, 20, 3, 30], 2)).toEqual([[1, 2, 3], [10, 20, 30]]);
  });
});

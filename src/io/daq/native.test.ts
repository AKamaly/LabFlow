// The DAQ drivers through the real path (native host process, koffi, a loaded dylib) against fake LJM and
// uldaq libraries compiled here with the system compiler. Skipped, with the reason printed, when there is no compiler.
import { afterAll, describe, expect, it } from 'vitest';
import { nativeHost } from '../../engine/native/client';
import { realClock, NodeRegistry, parseConfig, type NodeContext, type NodeDef } from '../../engine/registry';
import { makeCtx } from '../../engine/nodes/test-helpers';
import { registerBundledPack } from '../../engine/packs';
import { bundledPacks } from '../../engine/packs/bundled';
import { HostFfi } from '../ffi';
import { buildFakeDaqLibs } from './c-fakes';

const libs = buildFakeDaqLibs();
const skip = 'skip' in libs ? libs.skip : '';
if (skip) console.warn(`[daq native tests skipped] ${skip}`);
const LJM = 'skip' in libs ? '' : libs.ljm;
const UL = 'skip' in libs ? '' : libs.uldaq;

const reg = new NodeRegistry();
for (const b of bundledPacks()) registerBundledPack(b.manifest, b.definition, reg);

let seq = 0;
function runCtx(): { ctx: NodeContext; end(): void } {
  const ac = new AbortController();
  return { ctx: makeCtx({ signal: ac.signal, clock: realClock, runId: `daq-native-${++seq}` }), end: () => ac.abort(new DOMException('The run ended.', 'AbortError')) };
}
async function node(kind: string, inputs: Record<string, unknown>, ctx: NodeContext, config: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const def = reg.get(kind) as NodeDef<any>;
  const c = parseConfig(def, config);
  if (!c.ok) throw new Error(c.error);
  return def.evaluate(inputs, ctx, c.config);
}

afterAll(async () => {
  await nativeHost().dispose();
});

describe.skipIf(!!skip)('LabJack pack through the native host (fake LJM dylib)', () => {
  it('opens, reads, writes, scans and closes', async () => {
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', { device: '470099999' }, ctx, { library: LJM, deviceType: 'T7', connection: 'USB' });
    expect(o).toMatchObject({ errOut: { status: false }, model: 'T7', serial: '470099999', simulated: false });
    const ai = await node('daq-labjack/aiRead', { session: o.session, channels: 'AIN0, AIN3' }, ctx, { range: 1 });
    expect(ai.errOut.status).toBe(false);
    expect(ai.values).toEqual([0.125, 0.875]);
    await node('daq-labjack/aoWrite', { session: o.session, channels: ['DAC0'], values: [3.3] }, ctx);
    expect((await node('daq-labjack/aiRead', { session: o.session, channels: 'DAC0, AIN3_RANGE' }, ctx)).values).toEqual([3.3, 1]);
    await node('daq-labjack/doWrite', { session: o.session, lines: 'FIO2', values: 1 }, ctx);
    expect((await node('daq-labjack/diRead', { session: o.session, lines: 'FIO2, FIO3' }, ctx)).values).toEqual([1, 0]);

    const s = await node('daq-labjack/scanStart', { session: o.session, channels: 'AIN1, AIN4', rate: 3000, buffer: 3 }, ctx);
    expect(s.errOut.status).toBe(false);
    expect(s.rate).toBe(1e6 / 333);
    const a = await node('daq-labjack/scanRead', { session: o.session }, ctx);
    expect(a.waveforms.map((w: { y: number[] }) => w.y)).toEqual([[2000, 2001, 2002], [8000, 8001, 8002]]);
    expect(a.waveforms[0].dt).toBe(333 / 1e6);
    expect(a.backlog).toBe(3);
    expect((await node('daq-labjack/scanStop', { session: o.session }, ctx)).errOut.status).toBe(false);
    expect((await node('daq-labjack/close', { session: o.session }, ctx)).errOut.status).toBe(false);
    end();
  });

  it('maps LJM error 1227 to its text through LJM_ErrorToString', async () => {
    const { ctx, end } = runCtx();
    const bad = await node('daq-labjack/open', { device: 'NOPE' }, ctx, { library: LJM });
    expect(bad.errOut).toEqual({ status: true, code: 5802, source: 'LJM_Open failed: LJM error 1227 (LJME_DEVICE_NOT_FOUND).' });
    const o = await node('daq-labjack/open', {}, ctx, { library: LJM });
    const r = await node('daq-labjack/aiRead', { session: o.session, channels: 'AIN0, AIN13' }, ctx);
    expect(r.errOut).toEqual({ status: true, code: 5803,
      source: 'LJM_eReadNames failed: LJM error 1227 (LJME_DEVICE_NOT_FOUND). The error was at register address 26.' });
    end();
  });

  it('a library crash in a stream read fails that node, and the session then says it was lost', async () => {
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', {}, ctx, { library: LJM });
    await node('daq-labjack/scanStart', { session: o.session, channels: 'AIN0', rate: 1000, buffer: 666 }, ctx);
    const r = await node('daq-labjack/scanRead', { session: o.session }, ctx);
    expect(r.errOut).toEqual({ status: true, code: 5805,
      source: 'The LabJack LJM library crashed in LJM_eStreamRead. Any open device was closed; open it again.' });
    const again = await node('daq-labjack/aiRead', { session: o.session, channels: 'AIN0' }, ctx);
    expect(again.errOut.code).toBe(5804);
    const fresh = await node('daq-labjack/open', {}, ctx, { library: LJM });
    expect((await node('daq-labjack/aiRead', { session: fresh.session, channels: 'AIN0' }, ctx)).values).toEqual([0.125]);
    end();
  });

  it('abort during a blocked stream read settles in under 1 s', async () => {
    const { ctx, end } = runCtx();
    const o = await node('daq-labjack/open', {}, ctx, { library: LJM });
    await node('daq-labjack/scanStart', { session: o.session, channels: 'AIN0', rate: 1000, buffer: 777 }, ctx);
    const t = Date.now();
    const p = node('daq-labjack/scanRead', { session: o.session }, ctx);
    setTimeout(end, 100);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe.skipIf(!!skip)('MCC pack through the native host (fake uldaq dylib)', () => {
  it('finds devices, passes the descriptor by value, and picks one by unique id', async () => {
    const { ctx, end } = runCtx();
    const first = await node('daq-mcc/open', {}, ctx, { library: UL });
    expect(first).toMatchObject({ errOut: { status: false }, model: 'USB-1208FS-Plus', serial: '01A2B3C4' });
    const byId = await node('daq-mcc/open', { device: '01FFEE00' }, ctx, { library: UL });
    expect(byId).toMatchObject({ model: 'USB-201', serial: '01FFEE00' });
    expect((await node('daq-mcc/aiRead', { session: byId.session, channels: '0' }, ctx)).values).toEqual([9.5]);
    const none = await node('daq-mcc/open', { device: 'USB-9999' }, ctx, { library: UL });
    expect(none.errOut).toEqual({ status: true, code: 5802,
      source: 'No MCC device matches "USB-9999". Found: USB-1208FS-Plus (01A2B3C4), USB-201 (01FFEE00).' });
    end();
  });

  it('reads and writes analog and digital values with the uldaq enums', async () => {
    const { ctx, end } = runCtx();
    const o = await node('daq-mcc/open', {}, ctx, { library: UL });
    const ai = await node('daq-mcc/aiRead', { session: o.session, channels: 'AI0, 3' }, ctx, { range: 'BIP5VOLTS', mode: 'DIFFERENTIAL' });
    // The fake encodes its arguments: channel + mode / 10 + range / 10000.
    expect(ai.values).toEqual([0 + 0.1 + 0.0006, 3 + 0.1 + 0.0006]);
    const bad = await node('daq-mcc/aiRead', { session: o.session, channels: '9' }, ctx);
    expect(bad.errOut).toEqual({ status: true, code: 5803, source: 'ulAIn failed: UL error 20 (Fake UL error 20).' });
    expect((await node('daq-mcc/aoWrite', { session: o.session, channels: 'AO1', values: 4.25 }, ctx, { range: 'UNI10VOLTS' })).errOut.status).toBe(false);
    const ffi = new HostFfi();
    expect((await ffi.call({ path: UL }, 'double fake_ul_aout(int ch)', [1])).ret).toBe(4.25);
    expect((await ffi.call({ path: UL }, 'int fake_ul_aout_range(void)', [])).ret).toBe(1005);
    expect((await node('daq-mcc/diRead', { session: o.session, lines: 'FIRSTPORTA' }, ctx)).values).toEqual([0x5a]);
    expect((await node('daq-mcc/doWrite', { session: o.session, lines: 'FIRSTPORTB', values: 0xa5 }, ctx)).errOut.status).toBe(false);
    expect((await node('daq-mcc/diRead', { session: o.session, lines: '11' }, ctx)).values).toEqual([0xa5]);
    expect((await node('daq-mcc/close', { session: o.session }, ctx)).errOut.status).toBe(false);
    end();
  });

  it('scans continuously into kept memory and reads across the buffer wrap', async () => {
    const { ctx, end } = runCtx();
    const o = await node('daq-mcc/open', {}, ctx, { library: UL });
    const s = await node('daq-mcc/scanStart', { session: o.session, channels: '2, 3', rate: 5, buffer: 2 }, ctx);
    expect(s.errOut.status).toBe(false);
    expect(s.rate).toBe(5);
    const got: number[][] = [[], []];
    for (let i = 0; i < 12; i++) {   // the circular buffer holds 20 scans, so 24 scans wrap it once
      const r = await node('daq-mcc/scanRead', { session: o.session }, ctx);
      expect(r.errOut.status).toBe(false);
      expect(r.waveforms[0].dt).toBe(0.2);
      r.waveforms.forEach((w: { y: number[] }, c: number) => got[c].push(...w.y));
    }
    expect(got[0]).toEqual(Array.from({ length: 24 }, (_, k) => 2000 + k));
    expect(got[1]).toEqual(Array.from({ length: 24 }, (_, k) => 3000 + k));
    const gap = await node('daq-mcc/scanStart', { session: o.session, channels: '0, 2', rate: 5, buffer: 2 }, ctx);
    expect(gap.errOut).toMatchObject({ code: 5805 });
    expect((await node('daq-mcc/scanStop', { session: o.session }, ctx)).errOut.status).toBe(false);
    const order = await node('daq-mcc/scanStart', { session: o.session, channels: '0, 2', rate: 5, buffer: 2 }, ctx);
    expect(order.errOut).toEqual({ status: true, code: 5806, source: 'MCC scans read a run of channels in order, such as 0, 1, 2, 3.' });
    end();
  });

  it('reports a buffer overrun instead of returning overwritten samples', async () => {
    const { ctx, end } = runCtx();
    const ffi = new HostFfi();
    const o = await node('daq-mcc/open', {}, ctx, { library: UL });
    await node('daq-mcc/scanStart', { session: o.session, channels: '0', rate: 5, buffer: 2 }, ctx);
    await ffi.call({ path: UL }, 'void fake_ul_burst(int n)', [50]);
    const r = await node('daq-mcc/scanRead', { session: o.session }, ctx);
    await ffi.call({ path: UL }, 'void fake_ul_burst(int n)', [1]);
    expect(r.errOut).toEqual({ status: true, code: 5805,
      source: 'The MCC scan buffer (20 scans) overran because LabFlow read too slowly. Read more often, or read more scans each time.' });
    end();
  });
});

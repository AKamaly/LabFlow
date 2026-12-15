import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startFakeBridge, type FakeBridge } from '../../../test/fixtures/interop/fake-bridge';
import { closeAllBridges, setBridgeTokenProvider } from '../../io/lvbridge';
import type { DataType } from '../../shared/types/datatype';
import { declaredPorts, parseConfig, resolvePorts } from '../registry';
import { BRIDGE_ERROR_CODE, lvCallConfigFromInfo, refreshLvCallConfig } from './lvbridge';
import { runAsync, testRegistry } from './test-helpers';

const TOKEN = 'tok';
const REC: DataType = { k: 'record', fields: [{ name: 'gain', type: { k: 'f64' } }, { name: 'label', type: { k: 'string' } }] };
const ARR: DataType = { k: 'array', of: { k: 'i32' } };
const E = { k: 'error' } as const;
const calls: Record<string, unknown>[] = [];

let bridge: FakeBridge;
beforeEach(async () => {
  calls.length = 0;
  bridge = await startFakeBridge({
    token: TOKEN,
    vis: {
      'C:\\t\\scale.vi': {
        inputs: [{ name: 'settings', type: REC, required: true }, { name: 'counts', type: ARR }],
        outputs: [{ name: 'settings out', type: REC }, { name: 'doubled', type: ARR }],
        run: (i) => {
          calls.push(i);
          const s = i.settings as { gain: number; label: string };
          return { outputs: { 'settings out': { gain: s.gain * 10, label: `${s.label}!` }, doubled: ((i.counts as number[]) ?? []).map((x) => x * 2) } };
        },
      },
      'C:\\t\\fails.vi': {
        inputs: [], outputs: [{ name: 'value', type: { k: 'f64' } }],
        run: () => ({ outputs: { value: 1 }, error: { status: true, code: -200279, source: 'DAQ read' } }),
      },
      'C:\\t\\slow.vi': { inputs: [], outputs: [], run: () => 'hang' },
    },
  });
  setBridgeTokenProvider(() => TOKEN);
});
afterEach(async () => {
  await closeAllBridges();
  await bridge.close();
  setBridgeTokenProvider(() => undefined);
});

const cfg = (vi: string, extra: Record<string, unknown> = {}) => ({
  host: bridge.resource,
  vi,
  connector: vi.endsWith('scale.vi')
    ? { inputs: [{ name: 'settings', type: REC, required: true }, { name: 'counts', type: ARR }], outputs: [{ name: 'settings out', type: REC }, { name: 'doubled', type: ARR }] }
    : vi.endsWith('fails.vi') ? { inputs: [], outputs: [{ name: 'value', type: { k: 'f64' } }] } : { inputs: [], outputs: [] },
  ...extra,
});

describe('lv.call', () => {
  it('is registered with ports from the stored connector plus error in and error out', () => {
    const def = testRegistry().get('lv.call')!;
    expect(def).toMatchObject({ category: 'Program', effects: 'instrument' });
    expect(def.doc).toContain('LabVIEW is a trademark of National Instruments.');
    const parsed = parseConfig(def, cfg('C:\\t\\scale.vi'));
    expect(parsed.ok).toBe(true);
    const ports = declaredPorts(def, (parsed as { config: unknown }).config);
    expect(ports.inputs.map((p) => [p.id, p.label, p.optional ?? false])).toEqual([
      ['vi:settings', 'settings', false], ['vi:counts', 'counts', true], ['errorIn', 'error in', true],
    ]);
    expect(ports.outputs.map((p) => p.id)).toEqual(['vi:settings out', 'vi:doubled', 'errorOut']);
    const resolved = resolvePorts(def, cfg('C:\\t\\scale.vi'), { 'vi:settings': REC });
    expect(resolved).toMatchObject({ outputs: [{ type: REC }, { type: ARR }, { type: E }] });
  });

  it('with no config has only error in and error out', () => {
    const def = testRegistry().get('lv.call')!;
    const ports = declaredPorts(def, (parseConfig(def, {}) as { config: unknown }).config);
    expect(ports.inputs.map((p) => p.id)).toEqual(['errorIn']);
    expect(ports.outputs.map((p) => p.id)).toEqual(['errorOut']);
  });

  it('calls the VI on the bridge and round-trips a record and an array', async () => {
    const out = await runAsync('lv.call', { 'vi:settings': { gain: 2, label: 'a' }, 'vi:counts': [1, -4] }, cfg('C:\\t\\scale.vi'));
    expect(out).toEqual({ 'vi:settings out': { gain: 20, label: 'a!' }, 'vi:doubled': [2, -8], errorOut: { status: false, code: 0, source: '' } });
  });

  it('leaves an unwired optional terminal out of the call so the VI uses its own default', async () => {
    await runAsync('lv.call', { 'vi:settings': { gain: 1, label: '' } }, cfg('C:\\t\\scale.vi'));
    expect(calls[0]).toEqual({ settings: { gain: 1, label: '' } });
  });

  it("maps the VI's own error to error out", async () => {
    const out = await runAsync('lv.call', {}, cfg('C:\\t\\fails.vi'));
    expect(out.errorOut).toEqual({ status: true, code: -200279, source: 'DAQ read' });
    expect(out['vi:value']).toBe(1);
  });

  it('maps a gateway failure to error out with default outputs', async () => {
    const out = await runAsync('lv.call', {}, { ...cfg('C:\\t\\fails.vi'), vi: 'C:\\t\\gone.vi' });
    expect(out.errorOut).toEqual({ status: true, code: 7, source: 'lv.call C:\\t\\gone.vi: LabVIEW bridge: No VI at C:\\t\\gone.vi.' });
    expect(out['vi:value']).toBe(0);
  });

  it('maps an output of the wrong shape to error out', async () => {
    const bad = cfg('C:\\t\\fails.vi', { connector: { inputs: [], outputs: [{ name: 'value', type: { k: 'string' } }] } });
    const out = await runAsync('lv.call', {}, bad);
    expect(out.errorOut).toMatchObject({ status: true, code: BRIDGE_ERROR_CODE });
    expect(out.errorOut.source).toContain('Bridge value "value" should be text, got 1.');
  });

  it('skips the call when error in carries an error', async () => {
    const err = { status: true, code: 42, source: 'upstream' };
    const out = await runAsync('lv.call', { errorIn: err, 'vi:settings': { gain: 1, label: '' } }, cfg('C:\\t\\scale.vi'));
    expect(out.errorOut).toEqual(err);
    expect(out['vi:doubled']).toEqual([]);
    expect(calls).toHaveLength(0);
    expect(bridge.received).toHaveLength(0);
  });

  it('abort cancels a running call within 1 s', async () => {
    const ac = new AbortController();
    const t0 = Date.now();
    const p = runAsync('lv.call', {}, cfg('C:\\t\\slow.vi'), { signal: ac.signal });
    setTimeout(() => ac.abort(), 50);
    const err = await p.catch((e) => e);
    expect(err.name).toBe('AbortError');
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('a wrong token stops the run with a plain message', async () => {
    setBridgeTokenProvider(() => 'nope');
    await expect(runAsync('lv.call', {}, cfg('C:\\t\\fails.vi'))).rejects.toThrow(/refused the token\. Copy the token shown by the bridge/);
  });

  it('no saved token stops the run with a plain message', async () => {
    setBridgeTokenProvider(() => undefined);
    await expect(runAsync('lv.call', {}, cfg('C:\\t\\fails.vi'))).rejects.toThrow(/^No bridge token is saved for 127\.0\.0\.1:\d+\./);
  });

  it('refuses to run without a bridge address or VI path', async () => {
    await expect(runAsync('lv.call', {}, {})).rejects.toThrow('This bridge call has no bridge address or VI path. Set both in the Inspector.');
  });

  it('builds its config from the bridge info at edit time', async () => {
    const c = await refreshLvCallConfig(bridge.resource, 'C:\\t\\scale.vi');
    expect(c).toEqual(lvCallConfigFromInfo(bridge.resource, {
      vi: 'C:\\t\\scale.vi',
      inputs: [{ name: 'settings', type: REC, required: true }, { name: 'counts', type: ARR, required: false }],
      outputs: [{ name: 'settings out', type: REC }, { name: 'doubled', type: ARR }],
    }));
    expect(c).toMatchObject({ host: bridge.resource, vi: 'C:\\t\\scale.vi', timeoutMs: 0 });
  });
});

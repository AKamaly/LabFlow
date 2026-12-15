// Bundled packs (the DAQ packs) in the Pack Manager: listed, turned off and on, never uninstalled.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PackHost } from '../../engine/packs';
import { bundledPacks } from '../../engine/packs/bundled';
import { BUNDLED_MANIFESTS } from '../../engine/packs/bundled-manifests';
import { SettingsStore } from '../settings';
import { packIpcHandlers, PACK_IPC } from './ipc';
import { PackService } from './manager';

const roots: string[] = [];
afterAll(() => { for (const d of roots) rmSync(d, { recursive: true, force: true }); });
function setup() {
  const base = mkdtempSync(join(tmpdir(), 'lf-bundled-'));
  roots.push(base);
  const settings = new SettingsStore(join(base, 'settings.json'));
  const svc = new PackService({ userRoot: join(base, 'user'), settings, bundled: BUNDLED_MANIFESTS });
  return { base, svc };
}

describe('bundled packs in the Pack Manager', () => {
  it('lists the DAQ packs after core with scope bundled and the kinds the engine loaded', async () => {
    const { svc } = setup();
    const host = new PackHost(bundledPacks());
    await host.reload(await svc.engineRequest());
    const rows = await svc.list(host.packs());
    expect(rows.map((r) => [r.id, r.scope, r.enabled])).toEqual([['core', 'core', true], ['daq-labjack', 'bundled', true], ['daq-mcc', 'bundled', true], ['daq-nidaqmx', 'bundled', true]]);
    expect(rows[1].kinds).toHaveLength(9);
    expect(rows[1].kinds).toContain('daq-labjack/scanRead');
  });

  it('turns a bundled pack off and on through IPC, and the engine follows', async () => {
    const { svc } = setup();
    const host = new PackHost(bundledPacks());
    const h = packIpcHandlers(svc, { pickFolder: async () => null, reloadEngine: async (req) => { await host.reload(req); return host.packs(); } });
    let rows = await h[PACK_IPC.setEnabled]('daq-mcc', 'bundled', false) as Awaited<ReturnType<PackService['list']>>;
    expect(rows.find((r) => r.id === 'daq-mcc')).toMatchObject({ enabled: false, kinds: [] });
    expect(host.registry.get('daq-mcc/open')).toBeUndefined();
    rows = await h[PACK_IPC.setEnabled]('daq-mcc', 'bundled', true) as typeof rows;
    expect(rows.find((r) => r.id === 'daq-mcc')?.enabled).toBe(true);
    expect(host.registry.get('daq-mcc/open')).toBeDefined();
  });

  it('refuses to uninstall a bundled pack or install a second copy', async () => {
    const { svc, base } = setup();
    await expect(svc.uninstall('daq-labjack', 'bundled')).rejects.toThrow('Packs that ship with LabFlow cannot be uninstalled. Turn them off instead.');
    const copy = join(base, 'copy');
    cpSync(resolve(__dirname, '../../../packs/daq-labjack'), copy, { recursive: true });
    await expect(svc.install(copy, 'user')).rejects.toThrow('Pack daq-labjack ships with LabFlow, so it cannot be installed again.');
    await expect(svc.setEnabled('nope', 'bundled', true)).rejects.toThrow('No bundled pack nope ships with LabFlow.');
  });
});

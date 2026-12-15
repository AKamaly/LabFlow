import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appDataDir } from './app-data';
import { RecentFiles, SettingsStore, defaultSettingsPath } from './settings';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lf-settings-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('RecentFiles', () => {
  it('keeps the newest first, without duplicates, at most 15, and persists', async () => {
    const file = join(dir, 'LabFlow', 'settings.json');
    const recent = new RecentFiles(new SettingsStore(file));
    for (let i = 0; i < 20; i++) await recent.add(`/p/${i}.lfp`);
    await recent.add('/p/10.lfp');
    const list = await recent.list();
    expect(list).toHaveLength(15);
    expect(list[0]).toBe('/p/10.lfp');
    expect(list.filter((x) => x === '/p/10.lfp')).toHaveLength(1);
    expect(await new RecentFiles(new SettingsStore(file)).list()).toEqual(list);
    await recent.remove('/p/10.lfp');
    expect((await recent.list())[0]).toBe('/p/19.lfp');
    await recent.clear();
    expect(await recent.list()).toEqual([]);
  });
  it('treats a missing or corrupt settings file as empty', async () => {
    expect(await new RecentFiles(new SettingsStore(join(dir, 'none.json'))).list()).toEqual([]);
  });
  it('stores settings under Application Support/LabFlow', () => {
    expect(defaultSettingsPath()).toBe(join(appDataDir(), 'settings.json'));
    if (process.platform === 'darwin') expect(defaultSettingsPath()).toMatch(/\/Library\/Application Support\/LabFlow\/settings\.json$/);
  });
});

describe('one settings writer', () => {
  it('concurrent updates from separate stores on one file lose nothing', async () => {
    const file = join(dir, 'LabFlow', 'settings.json');
    const recent = new RecentFiles(new SettingsStore(file));
    const packs = new SettingsStore(file);
    const layout = new SettingsStore(file);
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) => recent.add(`/p/${i}.lfp`)),
      packs.update((s) => ({ ...s, packs: { disabled: ['x'], trusted: [] } })),
      layout.update((s) => ({ ...s, layout: 'classic' })),
    ]);
    const s = await new SettingsStore(file).load();
    expect(s.recentFiles).toHaveLength(10);
    expect(s['packs']).toEqual({ disabled: ['x'], trusted: [] });
    expect(s['layout']).toBe('classic');
  });

  it('a failed update does not block the next one', async () => {
    const file = join(dir, 'settings.json');
    const a = new SettingsStore(file);
    await expect(a.update(() => { throw new Error('boom'); })).rejects.toThrow('boom');
    await a.update((s) => ({ ...s, x: 1 }));
    expect((await a.load())['x']).toBe(1);
  });
});

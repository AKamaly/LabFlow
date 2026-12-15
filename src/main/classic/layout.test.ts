import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RecentFiles, SettingsStore } from '../settings';
import { readLayout, writeLayout } from './layout';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lf-layout-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('layout setting', () => {
  it('defaults to LabFlow when nothing is saved', async () => {
    expect(await readLayout(new SettingsStore(join(dir, 'settings.json')))).toBe('labflow');
  });

  it('persists Classic across a new store on the same file', async () => {
    const file = join(dir, 'LabFlow', 'settings.json');
    expect(await writeLayout(new SettingsStore(file), 'classic')).toBe('classic');
    expect(await readLayout(new SettingsStore(file))).toBe('classic');
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ layout: 'classic' });
  });

  it('keeps the recent files when the layout changes', async () => {
    const store = new SettingsStore(join(dir, 'settings.json'));
    await new RecentFiles(store).add('/p/a.lfp');
    await writeLayout(store, 'classic');
    expect(await new RecentFiles(store).list()).toEqual(['/p/a.lfp']);
    await writeLayout(store, 'labflow');
    expect(await readLayout(store)).toBe('labflow');
  });

  it('reads an unknown saved value as LabFlow and refuses to write one', async () => {
    const store = new SettingsStore(join(dir, 'settings.json'));
    await store.save({ recentFiles: [], layout: 'tiles' });
    expect(await readLayout(store)).toBe('labflow');
    await expect(writeLayout(store, 'tiles' as never)).rejects.toThrow('Unknown layout "tiles".');
  });
});

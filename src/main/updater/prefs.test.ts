import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SettingsStore } from '../settings';
import { autoCheckDue, DAY_MS, loadPrefs, readPrefs, savePrefs, writePrefs } from './prefs';

describe('update settings', () => {
  it('checks automatically by default and reads a bad value as the default', () => {
    expect(readPrefs({ recentFiles: [] })).toEqual({ autoCheck: true, lastCheck: 0 });
    expect(readPrefs({ recentFiles: [], updates: 'x' })).toEqual({ autoCheck: true, lastCheck: 0 });
    expect(readPrefs({ recentFiles: [], updates: { autoCheck: false, lastCheck: 5 } })).toEqual({ autoCheck: false, lastCheck: 5 });
    expect(writePrefs({ recentFiles: ['a'], language: 'ar' }, { autoCheck: false })).toEqual({ recentFiles: ['a'], language: 'ar', updates: { autoCheck: false, lastCheck: 0 } });
  });

  it('runs the automatic check at most once a day, and never when it is turned off', () => {
    const now = 1_800_000_000_000;
    expect(autoCheckDue({ autoCheck: true, lastCheck: 0 }, now)).toBe(true);
    expect(autoCheckDue({ autoCheck: true, lastCheck: now - DAY_MS + 1000 }, now)).toBe(false);
    expect(autoCheckDue({ autoCheck: true, lastCheck: now - DAY_MS }, now)).toBe(true);
    expect(autoCheckDue({ autoCheck: true, lastCheck: now + DAY_MS }, now)).toBe(true);   // a clock set back
    expect(autoCheckDue({ autoCheck: false, lastCheck: 0 }, now)).toBe(false);
  });

  it('the toggle is saved in settings.json without touching the other settings', async () => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'lf-upd-prefs-'));
    try {
      const store = new SettingsStore(join(dir, 'settings.json'));
      await store.save({ recentFiles: ['/x.lfp'], language: 'en' });
      expect(await savePrefs(store, { autoCheck: false })).toEqual({ autoCheck: false, lastCheck: 0 });
      await savePrefs(store, { lastCheck: 42 });
      expect(await loadPrefs(store)).toEqual({ autoCheck: false, lastCheck: 42 });
      expect(await savePrefs(store, { autoCheck: true })).toEqual({ autoCheck: true, lastCheck: 42 });
      const raw = JSON.parse(fs.readFileSync(join(dir, 'settings.json'), 'utf8'));
      expect(raw).toMatchObject({ recentFiles: ['/x.lfp'], language: 'en', updates: { autoCheck: true, lastCheck: 42 } });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

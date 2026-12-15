import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: { on: vi.fn(), handle: vi.fn() } }));
import { getLocale, setLocale, t } from '../shared/i18n';
import { I18N_IPC } from '../shared/i18n/ipc';
import { readLanguageSync, setupI18n } from './i18n';
import { SettingsStore } from './settings';

function fakeIpc() {
  const on = new Map<string, (e: { returnValue?: unknown }) => void>();
  const handle = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
  return {
    on: (c: string, fn: (e: { returnValue?: unknown }) => void) => on.set(c, fn),
    handle: (c: string, fn: (e: unknown, ...a: unknown[]) => unknown) => handle.set(c, fn),
    getSync: () => { const e: { returnValue?: unknown } = {}; on.get(I18N_IPC.getSync)!(e); return e.returnValue; },
    set: (v: unknown) => handle.get(I18N_IPC.setLanguage)!({}, v),
  };
}

describe('main i18n', () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'lf-i18n-'));
  afterEach(() => setLocale('en'));

  it('follows the system language until a language is chosen', async () => {
    const file = join(dir, 'a.json');
    const ipc = fakeIpc();
    const changes: string[] = [];
    setupI18n({ store: new SettingsStore(file), systemLocale: 'ar-EG', onChange: (i) => void changes.push(i.locale), ipc: ipc as never });
    expect(ipc.getSync()).toEqual({ locale: 'ar', setting: 'system' });
    expect(getLocale()).toBe('ar');
    await ipc.set('en');
    expect(ipc.getSync()).toEqual({ locale: 'en', setting: 'en' });
    expect(changes).toEqual(['en']);
    expect(readLanguageSync(file)).toBe('en');
    expect(t('menu.file')).toBe('File');
  });

  it('keeps other settings and refuses unknown languages', async () => {
    const file = join(dir, 'b.json');
    fs.writeFileSync(file, JSON.stringify({ recentFiles: ['/x.lfp'], language: 'ar' }));
    const ipc = fakeIpc();
    setupI18n({ store: new SettingsStore(file), systemLocale: 'en-US', onChange: () => undefined, ipc: ipc as never });
    expect(getLocale()).toBe('ar');
    await expect(ipc.set('fr')).rejects.toThrow('Unknown language');
    await ipc.set('system');
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ recentFiles: ['/x.lfp'], language: 'system' });
    expect(getLocale()).toBe('en');
  });

  it('lets LABFLOW_LOCALE override the setting in dev', () => {
    const ipc = fakeIpc();
    setupI18n({ store: new SettingsStore(join(dir, 'c.json')), systemLocale: 'en-US', override: 'ar', onChange: () => undefined, ipc: ipc as never });
    expect(getLocale()).toBe('ar');
  });

  it('reads a missing or broken settings file as system', () => {
    expect(readLanguageSync(join(dir, 'none.json'))).toBe('system');
    fs.writeFileSync(join(dir, 'bad.json'), '{');
    expect(readLanguageSync(join(dir, 'bad.json'))).toBe('system');
  });
});

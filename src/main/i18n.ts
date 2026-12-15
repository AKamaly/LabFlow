// The UI language in main. The Language setting lives in settings.json ("system", "en" or "ar"); "system"
// follows the macOS language. Main sets its own locale (menus, native dialogs) and answers the preload's
// synchronous question, so each window renders in that language from its first frame. Changing the language saves
// the setting, rebuilds the menu and reloads the windows (the documents live in main, so nothing is lost).
import fs from 'node:fs';
import { ipcMain, type IpcMain } from 'electron';
import { isLanguageSetting, resolveLocale, setLocale, type LanguageSetting } from '../shared/i18n';
import { I18N_IPC, type I18nInfo } from '../shared/i18n/ipc';
import type { SettingsStore } from './settings';

/** Reads the Language setting without waiting (main needs it before the first menu and window). */
export function readLanguageSync(file: string): LanguageSetting {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { language?: unknown };
    return isLanguageSetting(raw.language) ? raw.language : 'system';
  } catch {
    return 'system';
  }
}

export interface I18nDeps {
  store: SettingsStore;
  /** app.getLocale() (for example "en-US" or "ar-EG"). */
  systemLocale: string;
  /** Dev and e2e only: LABFLOW_LOCALE overrides the setting (ignored when packaged). */
  override?: string | undefined;
  /** After a change: rebuild the menu and reload the windows. */
  onChange(info: I18nInfo): void | Promise<void>;
  ipc?: Pick<IpcMain, 'on' | 'handle'>;
}

export function setupI18n(deps: I18nDeps): { info(): I18nInfo } {
  const ipc = deps.ipc ?? ipcMain;
  let setting = readLanguageSync(deps.store.file);
  const info = (): I18nInfo => ({ locale: resolveLocale(deps.override || setting, deps.systemLocale), setting });
  setLocale(info().locale);
  ipc.on(I18N_IPC.getSync, (e) => {
    e.returnValue = info();
  });
  ipc.handle(I18N_IPC.setLanguage, async (_e, next: unknown): Promise<I18nInfo> => {
    if (!isLanguageSetting(next)) throw new Error(`Unknown language "${String(next)}".`);
    setting = next;
    await deps.store.update((s) => ({ ...s, language: next }));
    setLocale(info().locale);
    await deps.onChange(info());
    return info();
  });
  return { info };
}

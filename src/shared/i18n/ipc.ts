// The Language setting across processes. The preload asks main for the locale synchronously once, so the
// renderer's first render (and its module-level t() calls) is already in the right language.
import type { LanguageSetting, Locale } from './core';

export const I18N_IPC = {
  /** ipcRenderer.sendSync: returns I18nInfo. */
  getSync: 'i18n:getSync',
  /** invoke(setting): saves the Language setting, rebuilds the menu and reloads the windows. Resolves I18nInfo. */
  setLanguage: 'i18n:setLanguage',
} as const;

export interface I18nInfo {
  /** The locale in effect. */
  locale: Locale;
  /** What the user chose in Settings (system follows macOS). */
  setting: LanguageSetting;
}

export interface I18nApi {
  /** The locale in effect for this window, fixed until the window reloads. */
  readonly locale: Locale;
  readonly setting: LanguageSetting;
  setLanguage(setting: LanguageSetting): Promise<I18nInfo>;
}

declare module '../ipc' {
  interface LfApi {
    /** The UI language. */
    i18n: I18nApi;
  }
}

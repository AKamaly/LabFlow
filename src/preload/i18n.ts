// Window.lf.i18n. The locale is read once, synchronously, before the page's scripts run.
import type { IpcRenderer } from 'electron';
import { I18N_IPC, type I18nApi, type I18nInfo } from '../shared/i18n/ipc';

export function i18nApi(ipc: IpcRenderer): I18nApi {
  let info: I18nInfo = { locale: 'en', setting: 'system' };
  try {
    const r = ipc.sendSync(I18N_IPC.getSync) as I18nInfo | undefined;
    if (r && (r.locale === 'en' || r.locale === 'ar')) info = r;
  } catch {
    // Main did not answer (tests, a window without the handler): English.
  }
  return {
    locale: info.locale,
    setting: info.setting,
    setLanguage: (setting) => ipc.invoke(I18N_IPC.setLanguage, setting) as Promise<I18nInfo>,
  };
}

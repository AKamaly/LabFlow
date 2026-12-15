// The app's message catalogs and the current locale. Main and the renderer each set the locale once at
// start-up (main from settings, the renderer from the preload); a language change reloads the windows.
// Catalogs live in src/renderer/i18n/<locale>.json; English (en.json) is the source.
import enJson from '../../renderer/i18n/en.json';
import arJson from '../../renderer/i18n/ar.json';
import { isLocale, isRtl, SOURCE_LOCALE, translate, type Catalog, type Locale, type Params } from './core';

export * from './core';

export const CATALOGS: Record<Locale, Catalog> = { en: enJson as unknown as Catalog, ar: arJson as unknown as Catalog };

/** Every message key in the English catalog. */
export type MessageKey = Exclude<keyof typeof enJson, '$meta'>;

/** In the renderer the preload exposes the locale main resolved, so even module-level t() calls see it. */
function preloadLocale(): Locale {
  const l = (globalThis as { lf?: { i18n?: { locale?: unknown } } }).lf?.i18n?.locale;
  return isLocale(l) ? l : SOURCE_LOCALE;
}

let current: Locale = preloadLocale();

export function setLocale(locale: Locale): void {
  current = locale;
}

export function getLocale(): Locale {
  return current;
}

export function dirOf(locale: Locale = current): 'ltr' | 'rtl' {
  return isRtl(locale) ? 'rtl' : 'ltr';
}

/** The message for `key` in the current locale, with {name} placeholders filled from `params`. */
export function t(key: MessageKey, params?: Params): string {
  return translate(CATALOGS, current, key, params);
}

/** For keys built at run time (for example `menu.${id}`). Unknown keys show as themselves. */
export function tk(key: string, params?: Params): string {
  return translate(CATALOGS, current, key, params);
}

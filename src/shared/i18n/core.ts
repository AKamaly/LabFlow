// Localization core. English is the source language; every other catalog translates its keys.
// A message is plain text with {name} placeholders, or plural forms picked by the {count} parameter
// (Intl.PluralRules categories: zero, one, two, few, many, other). Catalogs are flat JSON objects; the key
// "$meta" holds the catalog's metadata (who wrote it and whether a native speaker reviewed it).

export type Locale = 'en' | 'ar';
export const LOCALES: readonly Locale[] = ['en', 'ar'];
export const SOURCE_LOCALE: Locale = 'en';
/** The Language setting: a locale, or follow the system. */
export type LanguageSetting = Locale | 'system';
export const LANGUAGE_SETTINGS: readonly LanguageSetting[] = ['system', 'en', 'ar'];

export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type Message = string | PluralForms;
export interface CatalogMeta {
  locale: Locale;
  /** The language's own name, for the Language setting. */
  name: string;
  dir: 'ltr' | 'rtl';
  /** False until a native speaker has reviewed every message. */
  reviewed: boolean;
  /** Who wrote the messages: "source" for English, "machine" for machine translation, "human". */
  origin: 'source' | 'machine' | 'human';
  note?: string;
}
export type Catalog = { $meta: CatalogMeta } & Record<string, Message | CatalogMeta>;
export type Params = Record<string, string | number | boolean | null | undefined>;

export function isLocale(v: unknown): v is Locale {
  return v === 'en' || v === 'ar';
}

export function isLanguageSetting(v: unknown): v is LanguageSetting {
  return v === 'system' || isLocale(v);
}

/** The locale in effect: an explicit setting wins, then the system locale ("ar-EG" is Arabic), then English. */
export function resolveLocale(setting: unknown, system: string | undefined | null): Locale {
  if (isLocale(setting)) return setting;
  const lang = String(system ?? '').toLowerCase().split(/[-_]/)[0];
  return isLocale(lang) ? lang : SOURCE_LOCALE;
}

export function isRtl(locale: Locale): boolean {
  return locale === 'ar';
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** The placeholder names in a message (every form of a plural message), sorted and unique. */
export function placeholdersOf(msg: Message): string[] {
  const texts = typeof msg === 'string' ? [msg] : Object.values(msg).filter((v): v is string => typeof v === 'string');
  const names = new Set<string>();
  for (const s of texts) for (const m of s.matchAll(PLACEHOLDER)) names.add(m[1]!);
  return [...names].sort();
}

/** Fills {name} placeholders. A missing parameter stays as written, so a mistake is visible. */
export function fill(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(PLACEHOLDER, (all, name: string) => {
    const v = params[name];
    return v === undefined || v === null ? all : String(v);
  });
}

function pick(msg: Message, locale: Locale, params?: Params): string {
  if (typeof msg === 'string') return msg;
  const n = Number(params?.['count']);
  const rule = Number.isFinite(n) ? new Intl.PluralRules(locale).select(n) : 'other';
  return msg[rule] ?? msg.other;
}

function messageOf(c: Catalog | undefined, key: string): Message | undefined {
  if (!c || key === '$meta' || !Object.prototype.hasOwnProperty.call(c, key)) return undefined;
  const m = c[key];
  return typeof m === 'string' || (m && typeof m === 'object' && 'other' in m) ? (m as Message) : undefined;
}

/** Looks a key up in the locale's catalog, then English, then shows the key itself. */
export function translate(catalogs: Partial<Record<Locale, Catalog>>, locale: Locale, key: string, params?: Params): string {
  const own = messageOf(catalogs[locale], key);
  if (own !== undefined) return fill(pick(own, locale, params), params);
  const src = messageOf(catalogs[SOURCE_LOCALE], key);
  if (src !== undefined) return fill(pick(src, SOURCE_LOCALE, params), params);
  return key;
}

/** The message keys of a catalog (everything but $meta). */
export function keysOf(c: Catalog): string[] {
  return Object.keys(c).filter((k) => k !== '$meta');
}

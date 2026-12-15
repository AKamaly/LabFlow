// The renderer's side of localization. The preload hands over the locale main resolved (settings, then
// the system language); src/shared/i18n reads it when it loads, so module-level t() calls already see it.
// A language change reloads the window.
import { dirOf, getLocale, tk, type Locale } from '../../shared/i18n';

export { dirOf, getLocale, t, tk, type MessageKey } from '../../shared/i18n';

/** The part of a Document this module touches. Typed structurally so main-side code that imports renderer modules
 * still compiles without the DOM library. */
export interface LocaleRoot { documentElement: { lang: string; dir: string } }

/** Sets lang and dir on a document's root element (the main window, or a Classic window). */
export function applyDocumentLocale(
  doc: LocaleRoot = (globalThis as unknown as { document: LocaleRoot }).document,
  locale: Locale = getLocale(),
): void {
  doc.documentElement.lang = locale;
  doc.documentElement.dir = dirOf(locale);
}

/**
 * A palette or help category as the user reads it. Categories are data (node definitions and palette groups are
 * keyed by their English names), so they are translated only where they are shown. Unknown categories, such as
 * a pack's own, show as written.
 */
export function categoryLabel(name: string): string {
  const key = `category.${name}`;
  const text = tk(key);
  return text === key ? name : text;
}

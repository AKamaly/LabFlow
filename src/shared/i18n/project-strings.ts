// The project string table. A project can carry its own translations for what its programs show the
// operator: panel labels and the text of program dialogs. Write the label or dialog text as `@key`, and put
// the text for each language under `strings` in the .lfproj file:
//   "strings": { "en": { "vin": "Input voltage" }, "ar": { "vin": "جهد الدخل" } }
// The current language wins, then English, then the text as written. `@@` at the start shows a literal `@`.
import { SOURCE_LOCALE } from './core';

export type ProjectStrings = Record<string, Record<string, string>>;

const REF = /^@([A-Za-z0-9_][A-Za-z0-9_.-]*)$/;

/** The key a text refers to, or null when it is ordinary text. */
export function projectStringKey(text: string): string | null {
  const m = REF.exec(text);
  return m ? m[1]! : null;
}

/** What `text` shows in `locale` given the project's string table. */
export function resolveProjectString(text: string, strings: ProjectStrings | undefined, locale: string): string {
  if (text.startsWith('@@')) return text.slice(1);
  const key = projectStringKey(text);
  if (!key) return text;
  return strings?.[locale]?.[key] ?? strings?.[SOURCE_LOCALE]?.[key] ?? text;
}

/** Keys used by `texts` that the table has in English but not in `locale` (for a translation check). */
export function missingProjectStrings(strings: ProjectStrings | undefined, locale: string): string[] {
  const src = strings?.[SOURCE_LOCALE] ?? {};
  const own = strings?.[locale] ?? {};
  return Object.keys(src).filter((k) => !(k in own)).sort();
}

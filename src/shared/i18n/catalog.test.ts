// Every locale carries every English key, with the same placeholders, and the copy rules hold.
import { describe, expect, it } from 'vitest';
import { CATALOGS, LOCALES, SOURCE_LOCALE, keysOf, placeholdersOf, translate, type Message } from './index';

const PLURAL_FORMS = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);
const en = CATALOGS[SOURCE_LOCALE];
const texts = (m: Message): string[] => (typeof m === 'string' ? [m] : Object.values(m));

describe('message catalogs', () => {
  for (const locale of LOCALES.filter((l) => l !== SOURCE_LOCALE)) {
    const cat = CATALOGS[locale];

    it(`${locale} has exactly the English keys`, () => {
      const missing = keysOf(en).filter((k) => !(k in cat));
      const extra = keysOf(cat).filter((k) => !(k in en));
      expect({ missing, extra }).toEqual({ missing: [], extra: [] });
    });

    it(`${locale} keeps every placeholder of each message`, () => {
      const wrong: string[] = [];
      for (const k of keysOf(en)) {
        const a = placeholdersOf(en[k] as Message);
        const b = placeholdersOf(cat[k] as Message);
        // A plural form may spell the number out ("one file"), but the message as a whole keeps {count}.
        if (a.join() !== b.join()) wrong.push(`${k}: ${a.join()} vs ${b.join()}`);
      }
      expect(wrong).toEqual([]);
    });

    it(`${locale} plural messages are plural objects with an other form`, () => {
      const wrong: string[] = [];
      for (const k of keysOf(en)) {
        const e = en[k] as Message;
        const m = cat[k] as Message;
        if (typeof e !== typeof m) wrong.push(`${k}: shape`);
        else if (typeof m === 'object' && (!m.other || Object.keys(m).some((f) => !PLURAL_FORMS.has(f)))) wrong.push(`${k}: forms`);
      }
      expect(wrong).toEqual([]);
    });

    it(`${locale} metadata marks a machine translation that is not reviewed`, () => {
      expect(cat.$meta.locale).toBe(locale);
      expect(cat.$meta.reviewed).toBe(false);
      expect(cat.$meta.origin).toBe('machine');
    });

    it(`${locale} has no empty messages`, () => {
      const empty = keysOf(cat).filter((k) => texts(cat[k] as Message).some((s) => !s.trim()) && !/separator/i.test(k));
      expect(empty).toEqual([]);
    });
  }

  it('Arabic reads right to left', () => {
    expect(CATALOGS.ar.$meta.dir).toBe('rtl');
    expect(CATALOGS.en.$meta.dir).toBe('ltr');
  });

  it('copy rules: no em dashes, and none of the retired product phrases', () => {
    const bad: string[] = [];
    for (const locale of LOCALES) {
      const cat = CATALOGS[locale];
      for (const k of keysOf(cat)) {
        for (const s of texts(cat[k] as Message)) {
          if (s.includes('—')) bad.push(`${locale} ${k}: em dash`);
          if (/plain english|\bATOMS\b/i.test(s)) bad.push(`${locale} ${k}: retired phrase`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('Arabic plurals pick the Arabic plural rule', () => {
    const one = translate(CATALOGS, 'ar', 'common.errorCount', { count: 1 });
    const two = translate(CATALOGS, 'ar', 'common.errorCount', { count: 2 });
    const few = translate(CATALOGS, 'ar', 'common.errorCount', { count: 3 });
    expect(new Set([one, two, few]).size).toBe(3);
    expect(few).toContain('3');
  });
});

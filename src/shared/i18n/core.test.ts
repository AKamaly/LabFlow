import { describe, expect, it } from 'vitest';
import { fill, isRtl, placeholdersOf, resolveLocale, translate, type Catalog } from './core';

const en: Catalog = {
  $meta: { locale: 'en', name: 'English', dir: 'ltr', reviewed: true, origin: 'source' },
  'a.hello': 'Hello {name}',
  'a.only': 'Only in English',
  'a.files': { one: '{count} file', other: '{count} files' },
};
const ar: Catalog = {
  $meta: { locale: 'ar', name: 'العربية', dir: 'rtl', reviewed: false, origin: 'machine' },
  'a.hello': 'مرحبا {name}',
  'a.files': { zero: 'لا ملفات', one: 'ملف واحد', two: 'ملفان', few: '{count} ملفات', many: '{count} ملفًا', other: '{count} ملف' },
};

describe('i18n core', () => {
  it('resolves the locale from the setting, then the system', () => {
    expect(resolveLocale('ar', 'en-US')).toBe('ar');
    expect(resolveLocale('system', 'ar-EG')).toBe('ar');
    expect(resolveLocale(undefined, 'en-EG')).toBe('en');
    expect(resolveLocale('fr', 'fr-FR')).toBe('en');
    expect(isRtl('ar')).toBe(true);
    expect(isRtl('en')).toBe(false);
  });

  it('fills placeholders and keeps unknown ones visible', () => {
    expect(fill('Hello {name}', { name: 'Sam' })).toBe('Hello Sam');
    expect(fill('Hello {name}', {})).toBe('Hello {name}');
    expect(placeholdersOf({ one: '{count} file', other: '{count} files in {dir}' })).toEqual(['count', 'dir']);
  });

  it('translates, falls back to English, then to the key', () => {
    const cats = { en, ar };
    expect(translate(cats, 'ar', 'a.hello', { name: 'علي' })).toBe('مرحبا علي');
    expect(translate(cats, 'ar', 'a.only')).toBe('Only in English');
    expect(translate(cats, 'ar', 'a.missing')).toBe('a.missing');
    expect(translate(cats, 'en', '$meta')).toBe('$meta');
  });

  it('picks plural forms by count with the locale rules', () => {
    const cats = { en, ar };
    expect(translate(cats, 'en', 'a.files', { count: 1 })).toBe('1 file');
    expect(translate(cats, 'en', 'a.files', { count: 3 })).toBe('3 files');
    expect(translate(cats, 'ar', 'a.files', { count: 0 })).toBe('لا ملفات');
    expect(translate(cats, 'ar', 'a.files', { count: 2 })).toBe('ملفان');
    expect(translate(cats, 'ar', 'a.files', { count: 5 })).toBe('5 ملفات');
    expect(translate(cats, 'ar', 'a.files', { count: 11 })).toBe('11 ملفًا');
  });
});

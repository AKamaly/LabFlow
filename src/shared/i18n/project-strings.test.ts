import { describe, expect, it } from 'vitest';
import { parseProject, serializeProject } from '../model/schema';
import type { ProjectDoc } from '../model/types';
import { missingProjectStrings, projectStringKey, resolveProjectString } from './project-strings';

const strings = { en: { vin: 'Input voltage', ok: 'Start test' }, ar: { vin: 'جهد الدخل' } };

describe('project string table', () => {
  it('resolves @key texts for the current language, then English, then as written', () => {
    expect(resolveProjectString('@vin', strings, 'ar')).toBe('جهد الدخل');
    expect(resolveProjectString('@vin', strings, 'en')).toBe('Input voltage');
    expect(resolveProjectString('@ok', strings, 'ar')).toBe('Start test');
    expect(resolveProjectString('@nope', strings, 'ar')).toBe('@nope');
    expect(resolveProjectString('@vin', undefined, 'ar')).toBe('@vin');
  });

  it('leaves ordinary text alone, and @@ shows a literal @', () => {
    expect(resolveProjectString('Voltage', strings, 'ar')).toBe('Voltage');
    expect(resolveProjectString('mail me @vin', strings, 'ar')).toBe('mail me @vin');
    expect(resolveProjectString('@@vin', strings, 'ar')).toBe('@vin');
    expect(projectStringKey('@a.b-c_1')).toBe('a.b-c_1');
    expect(projectStringKey('@ spaced')).toBeNull();
  });

  it('lists the English keys a language is missing', () => {
    expect(missingProjectStrings(strings, 'ar')).toEqual(['ok']);
    expect(missingProjectStrings(undefined, 'ar')).toEqual([]);
  });

  it('survives a save and a load of the project file', () => {
    const doc: ProjectDoc = { format: 'labflow.project', version: 1, name: 'P', programs: [], instruments: [], strings };
    const back = parseProject(serializeProject(doc));
    expect(back.ok && back.doc.strings).toEqual(strings);
    const plain = serializeProject({ ...doc, strings: undefined });
    expect(plain).not.toContain('strings');
  });
});

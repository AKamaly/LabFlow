// The migration layer. A test-only step proves the path a real schema change will take,
// newer files stay refused, and every shipped example and template still loads through it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseClass } from './classdoc';
import { FORMAT_VERSIONS, registerMigration, upgradeDoc, upgradeFile, type RawDoc } from './migrate';
import { parseGlobals } from './globals';
import { parsePoly } from './poly';
import { newProgram, parseProgram, parseProject, serializeProgram } from './schema';
import { parseTypeDef } from './typedef';

const ROOT = join(__dirname, '../../..');
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

describe('upgradeDoc', () => {
  it('passes a current file through unchanged and refuses a newer one', () => {
    const doc = { format: 'labflow.program', version: 1, x: 1 };
    expect(upgradeDoc(doc, 'labflow.program')).toEqual({ ok: true, doc, from: 1 });
    expect(upgradeDoc({ ...doc, version: 2 }, 'labflow.program')).toEqual({ ok: false, reason: 'newer', version: 2 });
  });

  it('leaves a file with no whole-number version to the schema', () => {
    expect(upgradeDoc({ format: 'labflow.program' }, 'labflow.program')).toMatchObject({ ok: true, from: null });
    expect(upgradeDoc({ format: 'labflow.program', version: '1' }, 'labflow.program')).toMatchObject({ ok: true, from: null });
  });

  it('runs registered steps in order, sets each version, and does not change the input', () => {
    const seen: number[] = [];
    cleanups.push(registerMigration('test.format', 1, (d) => { seen.push(d.version as number); return { ...d, a: 'added in 2' }; }));
    cleanups.push(registerMigration('test.format', 2, (d) => { seen.push(d.version as number); d.b = `${String(d.a)}, then 3`; return d; }));
    const input: RawDoc = { format: 'test.format', version: 1 };
    const r = upgradeDoc(input, 'test.format', 3);
    expect(r).toEqual({ ok: true, from: 1, doc: { format: 'test.format', version: 3, a: 'added in 2', b: 'added in 2, then 3' } });
    expect(seen).toEqual([1, 2]);
    expect(input).toEqual({ format: 'test.format', version: 1 });
  });

  it('refuses an older file when a step is missing', () => {
    cleanups.push(registerMigration('test.gap', 2, (d) => d));
    expect(upgradeDoc({ version: 1 }, 'test.gap', 3)).toEqual({ ok: false, reason: 'older', version: 1 });
    expect(upgradeFile({ version: 0 }, 'labflow.program', 'program')).toEqual({ ok: false, error: 'This program uses format 0, which this LabFlow cannot upgrade.' });
  });

  it('does not take two steps from the same version', () => {
    cleanups.push(registerMigration('test.dup', 1, (d) => d));
    expect(() => registerMigration('test.dup', 1, (d) => d)).toThrow(/already registered/);
  });
});

describe('parsers go through the migration layer', () => {
  it('a test-only v0 to v1 step makes a v0 program load (the path a real change takes)', () => {
    // Pretend version 0 named the description "summary".
    const v1 = JSON.parse(serializeProgram(newProgram('Old'))) as RawDoc;
    const { description, ...rest } = v1;
    const v0 = { ...rest, version: 0, summary: description ?? 'from v0' };
    expect(parseProgram(JSON.stringify(v0))).toEqual({ ok: false, error: 'This program uses format 0, which this LabFlow cannot upgrade.' });
    cleanups.push(registerMigration('labflow.program', 0, ({ summary, ...d }) => ({ ...d, description: String(summary ?? '') })));
    const r = parseProgram(JSON.stringify(v0));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.doc.version).toBe(1);
      expect(r.doc.description).toBe(description);
      // Saving writes the current version.
      expect(JSON.parse(serializeProgram(r.doc)).version).toBe(FORMAT_VERSIONS['labflow.program']);
    }
  });

  it('every format still refuses a newer file with the same message', () => {
    const newer = (format: string, extra: Record<string, unknown> = {}) => JSON.stringify({ format, version: 99, ...extra });
    expect(parseProgram(newer('labflow.program'))).toEqual({ ok: false, error: 'This program was saved by a newer LabFlow (format 99). Update LabFlow to open it.' });
    expect(parseProject(newer('labflow.project'))).toEqual({ ok: false, error: 'This project was saved by a newer LabFlow (format 99). Update LabFlow to open it.' });
    expect(parseGlobals(newer('labflow.globals'))).toMatchObject({ ok: false, error: expect.stringContaining('newer LabFlow (format 99)') });
    expect(parseTypeDef(newer('labflow.type'))).toEqual({ ok: false, error: 'This type definition was saved by a newer LabFlow (format 99). Update LabFlow to open it.' });
    expect(parseClass(newer('labflow.class'))).toEqual({ ok: false, error: 'This class was saved by a newer LabFlow (format 99). Update LabFlow to open it.' });
    expect(parsePoly(newer('labflow.poly'))).toEqual({ ok: false, error: 'This polymorphic program was saved by a newer LabFlow (format 99). Update LabFlow to open it.' });
  });

  it('every example and template file loads', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    const files = [...walk(join(ROOT, 'examples')), ...walk(join(ROOT, 'templates'))];
    const parsers: Record<string, (text: string) => { ok: boolean; error?: string }> = {
      '.lfp': parseProgram, '.lfproj': parseProject, '.lfclass': parseClass, '.lfglobals': parseGlobals, '.lftype': parseTypeDef, '.lfpoly': parsePoly,
    };
    let loaded = 0;
    const failures: string[] = [];
    for (const f of files) {
      const ext = Object.keys(parsers).find((e) => f.endsWith(e));
      if (!ext) continue;
      const r = parsers[ext]!(readFileSync(f, 'utf8'));
      if (!r.ok) failures.push(`${f}: ${r.error}`);
      loaded++;
    }
    expect(failures).toEqual([]);
    expect(loaded).toBeGreaterThanOrEqual(40);
  });
});

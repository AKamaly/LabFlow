// Guard: user-visible English in the renderer goes through the catalog (src/renderer/i18n/en.json).
// A failure lists file:line and the text. Fix it with t('key') and an en.json entry, or, for data, ids and
// units, add the exact string to guard-allowlist.json (globally, or for one file).
import fs from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listFiles, scanSource, scanTree, type Allowlist, type Finding } from './scan';

const ROOT = join(__dirname, '..', '..', '..');
const allow = JSON.parse(fs.readFileSync(join(__dirname, 'guard-allowlist.json'), 'utf8')) as Allowlist & { tsFiles?: Record<string, string[]> };
const en = JSON.parse(fs.readFileSync(join(__dirname, 'en.json'), 'utf8')) as Record<string, unknown>;
const show = (f: Finding[]) => f.map((x) => `${x.file}:${x.line} [${x.kind}] ${JSON.stringify(x.text)}`).join('\n');
const rel = (p: string) => relative(ROOT, p).split(sep).join('/');

describe('localization guard', () => {
  it('finds hard-coded user text in a .tsx sample', () => {
    const src = `export const A = () => <div title="Close window" aria-label={x ? 'Open' : 'Shut it'}>Hello {name}<b>{'Bye now'}</b></div>;
      toast('Saved the file.'); const items = [{ label: 'Run Again' }]; const cls = 'lf-a lf-b'; const k = 'num.add';`;
    const texts = scanSource('x.tsx', src, new Set()).map((f) => f.text);
    expect(texts).toEqual(expect.arrayContaining(['Close window', 'Open', 'Shut it', 'Hello', 'Bye now', 'Saved the file.', 'Run Again']));
    expect(texts).not.toContain('lf-a lf-b');
    expect(texts).not.toContain('num.add');
  });

  it('leaves no hard-coded user text in renderer .tsx files', () => {
    const found = scanTree(join(ROOT, 'src', 'renderer'), ROOT, allow);
    expect(show(found)).toBe('');
  });

  it('leaves no hard-coded user text in renderer .ts modules', () => {
    // Category names are data in .ts modules (palettes group and order by them); categoryLabel translates them.
    const categories = Object.keys(en).filter((k) => k.startsWith('category.')).map((k) => k.slice('category.'.length));
    const found: Finding[] = [];
    for (const f of listFiles(join(ROOT, 'src', 'renderer'), ['.ts'])) {
      const r = rel(f);
      if (allow.skip.some((s) => r.startsWith(s)) || r.startsWith('src/renderer/i18n/') || r.endsWith('.d.ts')) continue;
      const own = [...(allow.files?.[r] ?? []), ...(allow.tsFiles?.[r] ?? [])];
      found.push(...scanSource(r, fs.readFileSync(f, 'utf8'), new Set([...allow.strings, ...own, ...categories])));
    }
    expect(show(found)).toBe('');
  });

  it('uses only keys that exist in en.json', () => {
    const missing: string[] = [];
    const dirs = ['src/renderer', 'src/main', 'src/shared', 'src/preload'].map((d) => join(ROOT, d));
    for (const d of dirs) {
      for (const f of listFiles(d, ['.ts', '.tsx'])) {
        const src = fs.readFileSync(f, 'utf8');
        for (const m of src.matchAll(/\b(?:t|tr)\(\s*'([A-Za-z0-9_.]+)'/g)) if (!(m[1]! in en)) missing.push(`${rel(f)}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('has no unused keys in en.json', () => {
    const corpus = ['src/renderer', 'src/main', 'src/shared', 'src/preload']
      .flatMap((d) => listFiles(join(ROOT, d), ['.ts', '.tsx']))
      .map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    // Keys built at run time: categories (categoryLabel) and menu items (menu.ts).
    const dynamic = ['category.'];
    const unused = Object.keys(en).filter((k) => k !== '$meta' && !dynamic.some((p) => k.startsWith(p)) && !corpus.includes(`'${k}'`));
    expect(unused).toEqual([]);
  });
});

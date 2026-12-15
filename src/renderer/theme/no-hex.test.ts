// Guard: components use theme tokens only, never raw hex colours.
import fs from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...tsxFiles(p));
    else if (e.name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

describe('theme guard', () => {
  it('no .tsx file under src/renderer has a hex colour', () => {
    const hits: string[] = [];
    for (const f of tsxFiles(ROOT)) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/#[0-9a-f]{3,6}\b/i.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('tokens.css defines every token for light and dark', () => {
    const css = fs.readFileSync(join(__dirname, 'tokens.css'), 'utf8');
    for (const t of ['bg', 'panel', 'card', 'border', 'fg', 'muted', 'subtle', 'accent', 'accent-soft', 'ok', 'warn', 'bad', 'grid',
      'wire-number', 'wire-bool', 'wire-string', 'wire-record', 'wire-error', 'wire-session']) {
      expect(css.match(new RegExp(`--${t}:`, 'g'))?.length, t).toBe(2);
    }
  });
});

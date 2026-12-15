// A crafted library name made only of dots must not climb out of the import folder.
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importFromLabview } from './import/index';
import { safeStem } from './import/plan';

let dir = '';
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

const lib = (items: string) => `<?xml version='1.0' encoding='UTF-8'?>\n<Library LVVersion="0">\n${items}\n</Library>\n`;

describe('LabVIEW import output paths', () => {
  it('a stem made only of dots becomes item', () => {
    expect(safeStem('..', new Set())).toBe('item');
    expect(safeStem('...', new Set())).toBe('item');
    expect(safeStem('.', new Set())).toBe('item');
    expect(safeStem('a..b.vi', new Set())).toBe('a..b');
  });

  it('nested "...lvlib" libraries write nothing outside the output folder', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-i2-'));
    const src = join(dir, 'pkg', 'src');
    await mkdir(join(src, 'inner'), { recursive: true });
    await writeFile(join(src, '...lvlib'), lib('<Item Name="...lvlib" Type="Library" URL="inner/...lvlib"/>'));
    await writeFile(join(src, 'inner', '...lvlib'), lib('<Item Name="A.vi" Type="VI" URL="A.vi"/>'));
    await writeFile(join(src, 'inner', 'A.vi'), 'not a real vi');
    const outDir = join(dir, 'pkg', 'src', 'out');
    await importFromLabview(join(src, '...lvlib'), { outDir });
    // Nothing new beside the source or above it: only what was there, plus the output folder.
    expect((await readdir(src)).sort()).toEqual(['...lvlib', 'inner', 'out']);
    expect(await readdir(join(dir, 'pkg'))).toEqual(['src']);
    expect(await readdir(dir)).toEqual(['pkg']);
  });
});

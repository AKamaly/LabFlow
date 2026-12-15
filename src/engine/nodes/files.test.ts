import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run, runAsync } from './test-helpers';

const dir = () => mkdtempSync(join(tmpdir(), 'lf-files-'));

describe('file nodes', () => {
  it('writeText overwrites and appends; relative paths use programDir', async () => {
    const d = dir();
    await runAsync('file.writeText', { path: 'a.txt', text: 'one\n' }, {}, { programDir: d });
    await runAsync('file.writeText', { path: 'a.txt', text: 'two\n' }, { mode: 'append' }, { programDir: d });
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('one\ntwo\n');
    await runAsync('file.writeText', { path: 'a.txt', text: 'x' }, {}, { programDir: d });
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('x');
  });
  it('readText reads, and a missing file gives an error', async () => {
    const d = dir();
    writeFileSync(join(d, 'b.txt'), 'héllo');
    expect((await runAsync('file.readText', { path: 'b.txt' }, {}, { programDir: d })).text).toBe('héllo');
    const r = await runAsync('file.readText', { path: 'nope.txt' }, {}, { programDir: d });
    expect(r.errOut.status).toBe(true);
    expect(r.text).toBe('');
  });
  it('two CSV appends give a header plus 2 rows with a quoted comma field', async () => {
    const d = dir();
    await runAsync('file.appendCsvRow', { path: 'r.csv', header: ['name', 'v'], values: ['a,b', 1.5] }, {}, { programDir: d });
    await runAsync('file.appendCsvRow', { path: 'r.csv', header: ['name', 'v'], values: ['say "hi"', 3.3012345678912] }, {}, { programDir: d });
    expect(readFileSync(join(d, 'r.csv'), 'utf8')).toBe('name,v\n"a,b",1.5\n"say ""hi""",3.30123457\n');
  });
  it('%.9g number formatting', async () => {
    const d = dir();
    await runAsync('file.appendCsvRow', { path: 'n.csv', values: [1e21, 0.00001234, 100, 123456789012] }, {}, { programDir: d });
    expect(readFileSync(join(d, 'n.csv'), 'utf8')).toBe('1e+21,1.234e-05,100,1.23456789e+11\n');
  });
  it('readCsv parses quotes, embedded newlines and a trailing newline', async () => {
    const d = dir();
    writeFileSync(join(d, 'q.csv'), 'a,b\r\n"x,1","he said ""y""\nz"\n');
    const r = await runAsync('file.readCsv', { path: 'q.csv' }, {}, { programDir: d });
    expect(r.rows).toEqual([['a', 'b'], ['x,1', 'he said "y"\nz']]);
  });
  it('writeText creates missing folders and errIn skips the write', async () => {
    const d = dir();
    await runAsync('file.writeText', { path: 'sub/x.txt', text: 'y' }, {}, { programDir: d });
    expect(existsSync(join(d, 'sub/x.txt'))).toBe(true);
    const errIn = { status: true, code: 1, source: 's' };
    const r = await runAsync('file.writeText', { path: 'z.txt', text: 'y', errIn }, {}, { programDir: d });
    expect(existsSync(join(d, 'z.txt'))).toBe(false);
    expect(r.errOut).toEqual(errIn);
  });
  it('path.build and path.split', () => {
    // path.build joins with this platform's separator (backslashes on Windows).
    expect(run('path.build', { base: '/data/runs', name: 'a.csv' }).path).toBe(join('/data/runs', 'a.csv'));
    expect(run('path.split', { path: '/data/runs/a.csv' })).toEqual({ dir: '/data/runs', name: 'a.csv' });
  });
});

import fs from 'node:fs';
import { mkdtemp, rm, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readText, renameRetry, writeAtomic } from './files';

let dir: string;
let p: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lf-files-'));
  p = join(dir, 'a.lfp');
  await writeFile(p, 'old');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('writeAtomic', () => {
  it('writeAtomic keeps the original when the write fails', async () => {
    vi.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(new Error('disk full'));
    await expect(writeAtomic(p, 'new')).rejects.toThrow('disk full');
    expect(await readText(p)).toBe('old');
    expect((await readdir(dir)).filter((f) => f.includes('.tmp-'))).toEqual([]);
  });
  it('writeAtomic leaves a .bak of the previous version', async () => {
    await writeAtomic(p, 'new');
    expect(await readText(p)).toBe('new');
    expect(await readText(p + '.bak')).toBe('old');
  });
  it('writes a new file with no .bak', async () => {
    const q = join(dir, 'fresh.lfp');
    await writeAtomic(q, 'hello');
    expect(await readText(q)).toBe('hello');
    expect((await readdir(dir)).sort()).toEqual(['a.lfp', 'fresh.lfp']);
  });
});

describe('writeAtomic temp names', () => {
  it('two writes to one path at once both succeed, and the last one wins', async () => {
    await Promise.all([writeAtomic(p, 'one'), writeAtomic(p, 'two'), writeAtomic(p, 'three')]);
    expect(['one', 'two', 'three']).toContain(await readText(p));
    expect((await readdir(dir)).filter((f) => f.includes('.tmp-'))).toEqual([]);
  });

  it('writes bytes too (Save Image)', async () => {
    const png = join(dir, 'x.png');
    await writeAtomic(png, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect([...fs.readFileSync(png)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});

describe('renameRetry (a file another process holds open on Windows)', () => {
  const busy = (code: string) => Object.assign(new Error(code), { code });

  it('on Windows retries EPERM, EACCES and EBUSY until the rename goes through', async () => {
    const codes = ['EPERM', 'EBUSY', 'EACCES'];
    let calls = 0;
    await renameRetry('a', 'b', { platform: 'win32', delayMs: 1, rename: async () => {
      calls++;
      const c = codes.shift();
      if (c) throw busy(c);
    } });
    expect(calls).toBe(4);
  });

  it('gives up after the last try, and never retries another error or another platform', async () => {
    let calls = 0;
    const rename = async () => { calls++; throw busy('EPERM'); };
    await expect(renameRetry('a', 'b', { platform: 'win32', tries: 3, delayMs: 1, rename })).rejects.toThrow('EPERM');
    expect(calls).toBe(3);
    calls = 0;
    await expect(renameRetry('a', 'b', { platform: 'darwin', delayMs: 1, rename })).rejects.toThrow('EPERM');
    expect(calls).toBe(1);
    calls = 0;
    await expect(renameRetry('a', 'b', { platform: 'win32', delayMs: 1, rename: async () => { calls++; throw busy('ENOENT'); } })).rejects.toThrow('ENOENT');
    expect(calls).toBe(1);
  });
});

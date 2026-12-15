import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runAsync } from './test-helpers';

const dir = fs.mkdtempSync(join(os.tmpdir(), 'lfbin-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('binary files', () => {
  it('big-endian u16 0x0102 writes bytes 01 02', async () => {
    const path = join(dir, 'be.bin');
    const r = await runAsync('bin.write', { path, value: 0x0102 }, { type: 'u16', endian: 'big' });
    expect([...fs.readFileSync(path)]).toEqual([1, 2]);
    expect(r.end).toBe(2);
  });

  it('little-endian u16 0x0102 writes bytes 02 01', async () => {
    const path = join(dir, 'le.bin');
    await runAsync('bin.write', { path, value: 0x0102 }, { type: 'u16' });
    expect([...fs.readFileSync(path)]).toEqual([2, 1]);
  });

  it('lists carry a u32 count unless prefix is false', async () => {
    const a = join(dir, 'pre.bin');
    await runAsync('bin.write', { path: a, value: [1, 2] }, { type: 'u8', list: true });
    expect([...fs.readFileSync(a)]).toEqual([2, 0, 0, 0, 1, 2]);
    const b = join(dir, 'nopre.bin');
    await runAsync('bin.write', { path: b, value: [1, 2] }, { type: 'u8', list: true, prefix: false });
    expect([...fs.readFileSync(b)]).toEqual([1, 2]);
  });

  it('round-trips f64 lists, chained by next offset', async () => {
    const path = join(dir, 'chain.bin');
    await runAsync('bin.write', { path, value: [1.5, -2.25] }, { type: 'f64', list: true, endian: 'big' });
    await runAsync('bin.write', { path, value: [7] }, { type: 'f64', list: true, endian: 'big' });
    const cfg = { type: 'f64', list: true, endian: 'big' };
    const first = await runAsync('bin.read', { path }, cfg);
    expect(first.value).toEqual([1.5, -2.25]);
    const second = await runAsync('bin.read', { path, offset: first.next }, cfg);
    expect(second.value).toEqual([7]);
    expect(second.next).toBe((await runAsync('bin.position', { path }, {})).size);
  });

  it('reads an unprefixed list to the end, or a counted prefix of it', async () => {
    const path = join(dir, 'raw.bin');
    await runAsync('bin.write', { path, value: [10, 20, 30, 40] }, { type: 'i16', list: true, prefix: false });
    expect((await runAsync('bin.read', { path }, { type: 'i16', list: true, prefix: false })).value).toEqual([10, 20, 30, 40]);
    const some = await runAsync('bin.read', { path, count: 2 }, { type: 'i16', list: true, prefix: false });
    expect(some.value).toEqual([10, 20]);
    expect(some.next).toBe(4);
  });

  it('writes at an offset, overwriting and growing', async () => {
    const path = join(dir, 'off.bin');
    await runAsync('bin.write', { path, value: [1, 2, 3, 4] }, { type: 'u8', list: true, prefix: false });
    await runAsync('bin.write', { path, value: 9, offset: 1 }, { type: 'u8' });
    await runAsync('bin.write', { path, value: 7, offset: 6 }, { type: 'u8' });
    expect([...fs.readFileSync(path)]).toEqual([1, 9, 3, 4, 0, 0, 7]);
  });

  it('round-trips strings, bools and signed values', async () => {
    const path = join(dir, 'mix.bin');
    await runAsync('bin.write', { path, value: 'héllo' }, { type: 'string' });
    await runAsync('bin.write', { path, value: true }, { type: 'bool' });
    await runAsync('bin.write', { path, value: -5 }, { type: 'i8' });
    const s = await runAsync('bin.read', { path }, { type: 'string' });
    expect(s.value).toBe('héllo');
    const b = await runAsync('bin.read', { path, offset: s.next }, { type: 'bool' });
    expect(b.value).toBe(true);
    expect((await runAsync('bin.read', { path, offset: b.next }, { type: 'i8' })).value).toBe(-5);
  });

  it('bin.position reports size, and exists false for a missing file', async () => {
    expect(await runAsync('bin.position', { path: join(dir, 'missing.bin') }, {})).toEqual({ size: 0, exists: false });
    expect((await runAsync('bin.position', { path: join(dir, 'mix.bin') }, {})).exists).toBe(true);
  });

  it('refuses reads past the end, missing files and bad input with plain messages', async () => {
    const path = join(dir, 'short.bin');
    await runAsync('bin.write', { path, value: 1 }, { type: 'u8' });
    await expect(runAsync('bin.read', { path }, { type: 'u32' })).rejects.toThrow(/ends at byte 1/);
    await expect(runAsync('bin.read', { path: join(dir, 'none.bin') }, {})).rejects.toThrow(/no file at/);
    await expect(runAsync('bin.read', { path, offset: 99 }, { type: 'u8' })).rejects.toThrow(/outside the file/);
    await expect(runAsync('bin.write', { path, value: 1 }, { type: 'u8', list: true })).rejects.toThrow(/not a list/);
    await expect(runAsync('bin.write', { path, value: 1, offset: -1 }, { type: 'u8' })).rejects.toThrow(/offset/);
  });
});

import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runAsync } from './test-helpers';

const dir = fs.mkdtempSync(join(os.tmpdir(), 'lfini-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const SAMPLE = '; top comment\r\nname = bench 1\r\n\r\n[psu]\r\n# limit in volts\r\nlimit = 5.5\r\nchannel=2\r\n\r\n[dmm]\r\nrange = auto\r\n';

describe('ini nodes', () => {
  it('ini.set keeps a comment line above the key, and key order', async () => {
    const path = join(dir, 'keep.ini');
    fs.writeFileSync(path, SAMPLE);
    const { ref } = await runAsync('ini.open', { path });
    await runAsync('ini.set', { ref, section: 'psu', key: 'limit', value: '6' });
    await runAsync('ini.save', { ref });
    await runAsync('ini.close', { ref });
    const after = fs.readFileSync(path, 'utf8');
    expect(after).toBe(SAMPLE.replace('limit = 5.5', 'limit = 6'));
    expect(after.indexOf('# limit in volts')).toBeLessThan(after.indexOf('limit = 6'));
  });

  it('adds new keys at the end of their section and new sections at the end of the file', async () => {
    const path = join(dir, 'add.ini');
    fs.writeFileSync(path, '[a]\nx = 1\n\n[b]\ny = 2\n');
    const { ref } = await runAsync('ini.open', { path });
    await runAsync('ini.set', { ref, section: 'a', key: 'z', value: '3' });
    await runAsync('ini.set', { ref, section: 'c', key: 'k', value: 'v' });
    await runAsync('ini.save', { ref });
    expect(fs.readFileSync(path, 'utf8')).toBe('[a]\nx = 1\nz = 3\n\n[b]\ny = 2\n\n[c]\nk = v\n');
  });

  it('creates a missing file on save, and reads sections and keys in order', async () => {
    const path = join(dir, 'new.ini');
    const { ref } = await runAsync('ini.open', { path });
    expect(fs.existsSync(path)).toBe(false);
    await runAsync('ini.set', { ref, section: 's1', key: 'b', value: '1' });
    await runAsync('ini.set', { ref, section: 's1', key: 'a', value: '2' });
    await runAsync('ini.set', { ref, section: 's2', key: 'c', value: '3' });
    await runAsync('ini.save', { ref });
    expect(fs.readFileSync(path, 'utf8')).toBe('[s1]\nb = 1\na = 2\n\n[s2]\nc = 3\n');
    expect((await runAsync('ini.sections', { ref })).names).toEqual(['s1', 's2']);
    expect((await runAsync('ini.keys', { ref, section: 's1' })).names).toEqual(['b', 'a']);
    expect((await runAsync('ini.keys', { ref, section: 'none' })).names).toEqual([]);
  });

  it('gets typed values with a default when the key is missing', async () => {
    const path = join(dir, 'get.ini');
    fs.writeFileSync(path, '[psu]\nlimit = 5.5\nenabled = Yes\ncount = 3\nbad = abc\nname = "  spaced  "\n');
    const { ref } = await runAsync('ini.open', { path });
    const get = (key: string, type: string, def?: unknown) => runAsync('ini.get', { ref, section: 'psu', key, default: def }, { type });
    expect(await get('limit', 'f64', 0)).toEqual({ value: 5.5, found: true });
    expect(await get('enabled', 'bool', false)).toEqual({ value: true, found: true });
    expect(await get('count', 'i32', 0)).toEqual({ value: 3, found: true });
    expect(await get('name', 'string', '')).toEqual({ value: '  spaced  ', found: true });
    expect(await get('missing', 'f64', 9)).toEqual({ value: 9, found: false });
    await expect(get('bad', 'f64', 0)).rejects.toThrow(/not a number/);
    await expect(get('limit', 'i32', 0)).rejects.toThrow(/not a whole number/);
  });

  it('quotes values that would lose their spaces, and refuses line breaks', async () => {
    const path = join(dir, 'q.ini');
    const { ref } = await runAsync('ini.open', { path });
    await runAsync('ini.set', { ref, section: 's', key: 'k', value: ' padded ' });
    await runAsync('ini.save', { ref });
    expect(fs.readFileSync(path, 'utf8')).toBe('[s]\nk = " padded "\n');
    const r2 = await runAsync('ini.open', { path });
    expect((await runAsync('ini.get', { ref: r2.ref, section: 's', key: 'k', default: '' }, {})).value).toBe(' padded ');
    await expect(runAsync('ini.set', { ref, section: 's', key: 'k', value: 'a\nb' })).rejects.toThrow(/line break/);
  });

  it('an unsaved change is dropped on close, and a closed config cannot be used', async () => {
    const path = join(dir, 'drop.ini');
    fs.writeFileSync(path, '[a]\nx = 1\n');
    const { ref } = await runAsync('ini.open', { path });
    await runAsync('ini.set', { ref, section: 'a', key: 'x', value: '2' });
    await runAsync('ini.close', { ref });
    expect(fs.readFileSync(path, 'utf8')).toBe('[a]\nx = 1\n');
    await expect(runAsync('ini.sections', { ref })).rejects.toThrow(/not open/);
  });

  it('keys above the first section use the empty section name', async () => {
    const path = join(dir, 'top.ini');
    fs.writeFileSync(path, '[a]\nx = 1\n');
    const { ref } = await runAsync('ini.open', { path });
    await runAsync('ini.set', { ref, section: '', key: 'title', value: 'T' });
    await runAsync('ini.save', { ref });
    expect(fs.readFileSync(path, 'utf8')).toBe('title = T\n[a]\nx = 1\n');
    expect((await runAsync('ini.get', { ref, section: '', key: 'title', default: '' }, {})).value).toBe('T');
  });
});

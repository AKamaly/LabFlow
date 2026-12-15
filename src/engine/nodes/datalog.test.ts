import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runAsync } from './test-helpers';

const dir = fs.mkdtempSync(join(os.tmpdir(), 'lflognode-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const groups = [{ name: 'g', channels: [{ name: 'v', unit: 'V', type: 'f64', dt: 0.5 }, { name: 'tag', type: 'text' }] }];

describe('log nodes', () => {
  it('open, write, setProp, close, then read back', async () => {
    const path = join(dir, 'a.lflog');
    const { ref } = await runAsync('log.open', { path }, { program: 'demo', groups });
    await runAsync('log.write', { ref, values: [1, 2, 3] }, { group: 'g', channel: 'v' });
    await runAsync('log.write', { ref, values: { t0: 0, dt: 0.5, y: [4, 5] } }, { group: 'g', channel: 'v' });
    await runAsync('log.write', { ref, values: 'ok' }, { group: 'g', channel: 'tag' });
    await runAsync('log.setProp', { ref, key: 'operator', value: 'Sam' });
    await runAsync('log.close', { ref });
    const all = await runAsync('log.read', { path, group: 'g', channel: 'v' }, {});
    expect(all).toEqual({ values: [1, 2, 3, 4, 5], truncated: false });
    expect((await runAsync('log.read', { path, group: 'g', channel: 'v', start: 1, count: 2 }, {})).values).toEqual([2, 3]);
    expect((await runAsync('log.read', { path, group: 'g', channel: 'tag' }, { type: 'text' })).values).toEqual(['ok']);
  });

  it('reports truncated for a file cut mid-block', async () => {
    const path = join(dir, 'cut.lflog');
    const { ref } = await runAsync('log.open', { path }, { groups });
    await runAsync('log.write', { ref, values: [1, 2] }, { group: 'g', channel: 'v' });
    await runAsync('log.write', { ref, values: [3, 4] }, { group: 'g', channel: 'v' });
    await runAsync('log.close', { ref });
    fs.truncateSync(path, fs.statSync(path).size - 3);
    expect(await runAsync('log.read', { path, group: 'g', channel: 'v' }, {})).toEqual({ values: [1, 2], truncated: true });
  });

  it('refuses a wrong channel, a wrong value type and a type setting that does not match', async () => {
    const path = join(dir, 'bad.lflog');
    const { ref } = await runAsync('log.open', { path }, { groups });
    await expect(runAsync('log.write', { ref, values: [1] }, { group: 'g', channel: 'zzz' })).rejects.toThrow(/no channel "zzz"/);
    await expect(runAsync('log.write', { ref, values: ['x'] }, { group: 'g', channel: 'v' })).rejects.toThrow(/holds numbers/);
    await expect(runAsync('log.write', { ref, values: [1] }, { group: 'g', channel: 'tag' })).rejects.toThrow(/holds text/);
    await runAsync('log.close', { ref });
    await expect(runAsync('log.read', { path, group: 'g', channel: 'tag' }, {})).rejects.toThrow(/change the type setting to text/);
    await expect(runAsync('log.read', { path: join(dir, 'nope.lflog'), group: 'g', channel: 'v' }, {})).rejects.toThrow(/no file at/);
    await expect(runAsync('log.write', { ref, values: [1] }, { group: 'g', channel: 'v' })).rejects.toThrow(/not open/);
  });
});

import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createLogWriter } from './writer';
import { parseLog, readLog } from './reader';

const dir = fs.mkdtempSync(join(os.tmpdir(), 'lflog-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const groups = [{ name: 'run', channels: [
  { name: 'volts', unit: 'V', type: 'f64' as const, dt: 0.001 },
  { name: 'count', unit: '', type: 'i32' as const },
  { name: 'note', unit: '', type: 'text' as const },
] }];

describe('.lflog files', () => {
  it('starts with the 8-byte magic, version 1 and a header length', () => {
    const p = join(dir, 'magic.lflog');
    createLogWriter(p, { program: 'demo', groups }).close();
    const b = fs.readFileSync(p);
    expect(b.subarray(0, 8)).toEqual(Buffer.from([0x4c, 0x46, 0x4c, 0x4f, 0x47, 0, 0, 0]));
    expect(b.readUInt32LE(8)).toBe(1);
    expect(JSON.parse(b.subarray(16, 16 + b.readUInt32LE(12)).toString()).program).toBe('demo');
  });

  it('round-trips f64, i32 and text channels with ranges and props', async () => {
    const p = join(dir, 'rt.lflog');
    const w = createLogWriter(p, { program: 'demo', groups, props: { operator: 'Sam' } });
    w.append('run', 'volts', [1.5, 2.5]);
    w.append('run', 'volts', [3.5]);
    w.append('run', 'count', [1, -2, 3]);
    w.append('run', 'note', ['a', 'héllo', '']);
    w.setProp('verdict', 'pass');
    w.close();
    const f = await readLog(p);
    expect(f.truncated).toBe(false);
    expect([...(f.channel('run', 'volts') as Float64Array)]).toEqual([1.5, 2.5, 3.5]);
    expect([...(f.channel('run', 'volts', 1, 2) as Float64Array)]).toEqual([2.5, 3.5]);
    expect([...(f.channel('run', 'count') as Float64Array)]).toEqual([1, -2, 3]);
    expect(f.channel('run', 'note', 1)).toEqual(['héllo', '']);
    expect(f.length('run', 'volts')).toBe(3);
    expect(f.props).toEqual({ operator: 'Sam', verdict: 'pass' });
    expect(() => f.channel('run', 'nope')).toThrow(/no channel "nope"/);
  });

  it('1,000,000 f64 samples write and read back in under 1 s', async () => {
    const p = join(dir, 'big.lflog');
    const data = new Float64Array(1_000_000);
    for (let i = 0; i < data.length; i++) data[i] = Math.sin(i / 100);
    const t0 = performance.now();
    const w = createLogWriter(p, { groups });
    w.append('run', 'volts', data);
    w.close();
    const f = await readLog(p);
    const back = f.channel('run', 'volts') as Float64Array;
    const ms = performance.now() - t0;
    expect(back.length).toBe(1_000_000);
    expect(back[999_999]).toBe(data[999_999]);
    expect(ms).toBeLessThan(1000);
  });

  it('a file cut mid-block reads with truncated: true and every whole block', () => {
    const p = join(dir, 'cut.lflog');
    const w = createLogWriter(p, { groups });
    w.append('run', 'volts', [1, 2, 3]);
    w.append('run', 'volts', [4, 5, 6]);
    w.close();
    const whole = fs.readFileSync(p);
    for (const cut of [5, 20]) {
      const f = parseLog(whole.subarray(0, whole.length - cut));
      expect(f.truncated).toBe(true);
      expect([...(f.channel('run', 'volts') as Float64Array)]).toEqual([1, 2, 3]);
    }
    const textCut = join(dir, 'cut2.lflog');
    const w2 = createLogWriter(textCut, { groups });
    w2.append('run', 'note', ['one', 'two']);
    w2.append('run', 'note', ['three']);
    w2.close();
    const b = fs.readFileSync(textCut);
    const f2 = parseLog(b.subarray(0, b.length - 2));
    expect(f2.truncated).toBe(true);
    expect(f2.channel('run', 'note')).toEqual(['one', 'two']);
  });

  it('refuses a file with the wrong magic or a newer version', () => {
    expect(() => parseLog(Buffer.from('not a log file at all, sorry'))).toThrow(/not a LabFlow data log/);
    const p = join(dir, 'v2.lflog');
    createLogWriter(p, { groups }).close();
    const b = fs.readFileSync(p);
    b.writeUInt32LE(2, 8);
    expect(() => parseLog(b)).toThrow(/version 2/);
  });

  it('refuses unknown channels and duplicate names', () => {
    const w = createLogWriter(join(dir, 'x.lflog'), { groups });
    expect(() => w.append('run', 'zzz', [1])).toThrow(/no channel "zzz"/);
    w.close();
    expect(() => createLogWriter(join(dir, 'y.lflog'), { groups: [{ name: 'g', channels: [] }, { name: 'g', channels: [] }] })).toThrow(/twice/);
  });
});

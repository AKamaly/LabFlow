import { describe, expect, it } from 'vitest';
import { channelToCsv, csvFileName } from './csv';
import { parseLog } from './reader';
import { createLogWriter } from './writer';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';

function sample() {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'lfcsv-'));
  const p = join(dir, 'a.lflog');
  const w = createLogWriter(p, { groups: [{ name: 'run 1', channels: [{ name: 'v', unit: 'V', type: 'f64', dt: 0.5 }, { name: 'tag', unit: '', type: 'text' }] }] });
  w.append('run 1', 'v', [1, 2.5]);
  w.append('run 1', 'tag', ['a,b', 'say "hi"']);
  w.close();
  const f = parseLog(fs.readFileSync(p));
  fs.rmSync(dir, { recursive: true });
  return f;
}

describe('channel CSV export', () => {
  it('writes index, time and value for a sampled channel', () => {
    expect(channelToCsv(sample(), 'run 1', 'v')).toBe('index,time_s,v (V)\r\n0,0,1\r\n1,0.5,2.5\r\n');
  });
  it('quotes text cells', () => {
    expect(channelToCsv(sample(), 'run 1', 'tag')).toBe('index,tag\r\n0,"a,b"\r\n1,"say ""hi"""\r\n');
  });
  it('names the file safely and refuses an unknown channel', () => {
    expect(csvFileName('run 1', 'v/x')).toBe('run_1-v_x.csv');
    expect(() => channelToCsv(sample(), 'run 1', 'zz')).toThrow(/no channel "zz"/);
  });
});

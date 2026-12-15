import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readLog } from './reader';
import { logFromSnapshot, snapshotLog } from './snapshot';
import { createLogWriter } from './writer';

describe('log snapshot (I6: File > Open Data Log)', () => {
  it('survives a structured clone and reads like the file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lf-snap-'));
    try {
      const path = join(dir, 'a.lflog');
      const w = createLogWriter(path, { created: '2026-12-14', program: 'P', props: { op: 'Sam' },
        groups: [{ name: 'g', channels: [{ name: 'v', unit: 'V', type: 'f64' }, { name: 'note', unit: '', type: 'text' }] }] });
      w.append('g', 'v', [1, 2, 3]);
      w.append('g', 'note', ['a', 'b']);
      w.close();
      const snap = structuredClone(snapshotLog(await readLog(path)));
      const f = logFromSnapshot(snap);
      expect(Array.from(f.channel('g', 'v') as Float64Array)).toEqual([1, 2, 3]);
      expect(Array.from(f.channel('g', 'v', 1, 1) as Float64Array)).toEqual([2]);
      expect(f.channel('g', 'note')).toEqual(['a', 'b']);
      expect(f.length('g', 'v')).toBe(3);
      expect(f.props).toMatchObject({ op: 'Sam' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { newProgram } from '../shared/model/schema';
import { RecoveryStore } from './recovery';

const dirs: string[] = [];
async function store(now = () => 1000): Promise<{ s: RecoveryStore; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'lf-recovery-'));
  dirs.push(dir);
  return { s: new RecoveryStore(join(dir, 'recovery'), now), dir };
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe('RecoveryStore', () => {
  it('recovery store round-trips a dirty doc and lists it on launch', async () => {
    const { s, dir } = await store(() => 1234);
    const doc = newProgram('Unsaved Work');
    doc.description = 'edited';
    await s.write('doc1', doc, '/Users/me/a.lfp');
    // A new store on the same folder stands for the next launch.
    const next = new RecoveryStore(join(dir, 'recovery'));
    expect(await next.list()).toEqual([{ docId: 'doc1', path: '/Users/me/a.lfp', savedAt: 1234, name: 'Unsaved Work' }]);
    expect(await next.read('doc1')).toEqual(doc);
  });

  it('keeps an unsaved doc with a null path, overwrites on a later write, and clear removes it', async () => {
    const { s, dir } = await store();
    await s.write('d2', newProgram('A'), null);
    await s.write('d2', newProgram('B'), null);
    expect(await s.list()).toEqual([{ docId: 'd2', path: null, savedAt: 1000, name: 'B' }]);
    await s.clear('d2');
    expect(await s.list()).toEqual([]);
    expect(await readdir(join(dir, 'recovery'))).toEqual([]);
  });

  it('lists nothing when the folder does not exist, and skips a corrupt entry', async () => {
    const { s, dir } = await store();
    expect(await s.list()).toEqual([]);
    await s.write('ok', newProgram('Good'), null);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(dir, 'recovery', 'bad.json'), '{ nope');
    expect((await s.list()).map((e) => e.docId)).toEqual(['ok']);
  });

  it('refuses a doc id that would escape the folder', async () => {
    const { s } = await store();
    await expect(s.write('../x', newProgram('A'), null)).rejects.toThrow(/recovery id/);
  });
});

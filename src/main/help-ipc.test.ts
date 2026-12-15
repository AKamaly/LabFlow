import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: { handle: () => undefined } }));
import { helpService } from './help-ipc';

const root = path.resolve(__dirname, '../..');

describe('help in main (I20)', () => {
  it('loads guides and the node reference, lists examples, and opens a copy of one', async () => {
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-ex-'));
    const opened: string[] = [];
    const svc = helpService({ root, userExamples: dest }, async (p) => (opened.push(p), { ok: true, value: 'doc1' }));
    const c = await svc.content();
    expect(c.ok && c.value.guides.length > 0 && c.value.nodes.length > 100).toBe(true);
    const ex = await svc.examples();
    expect(ex.ok && ex.value.some((e) => e.path === 'add-two-numbers.lfp')).toBe(true);
    expect(await svc.openExample('add-two-numbers.lfp')).toEqual({ ok: true, value: 'doc1' });
    expect(opened).toEqual([path.join(dest, 'add-two-numbers.lfp')]);
    expect(fs.existsSync(opened[0])).toBe(true);
    expect(await svc.openExample('../package.json')).toMatchObject({ ok: false });
  });
});

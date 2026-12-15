import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: { handle: () => undefined }, dialog: {} }));
import { ProgramBuilder } from '../engine/test-fixtures';
import { DocStore } from '../shared/store/doc-store';
import { typedefService } from './typedef-ipc';

describe('typedef files in the shell (I22)', () => {
  it('creates a type, reads it back, and Apply saves and updates the open programs that use it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-td-'));
    const store = new DocStore();
    const svc = typedefService(store);
    const { path: p, doc } = await svc.create(path.join(dir, 'Volt.lftype'));
    expect(doc).toMatchObject({ name: 'Volt', type: { k: 'f64' } });
    expect(await svc.read(p)).toEqual(doc);
    const prog = new ProgramBuilder('P').control('v', { k: 'ref', path: 'Volt.lftype' } as never, 1.5).doc;
    const id = store.open(prog, path.join(dir, 'p.lfp'));
    const after = { ...doc, type: { k: 'i32' as const } };
    const r = await svc.apply(p, doc, after);
    expect(r.updated).toEqual([id]);
    expect((await svc.read(p)).type).toEqual({ k: 'i32' });
    await expect(svc.apply(p, doc, { ...doc, name: '' })).rejects.toThrow();
  });
});

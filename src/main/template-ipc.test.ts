import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: { handle: () => undefined } }));
import { parseProject } from '../shared/model/schema';
import { builtInTemplatesDir } from './templates';
import { templateService } from './template-ipc';

describe('File > New from Template', () => {
  it('lists the shipped templates, instantiates one, and opens its project and main program', async () => {
    const opened: string[] = [];
    const svc = templateService({
      templatesDir: builtInTemplatesDir(path.join(__dirname, '../..')), defaultDir: '/Users/me/Documents/LabFlow',
      openProject: async (p) => {
        opened.push(p);
        const r = parseProject(fs.readFileSync(p, 'utf8'));
        return r.ok ? { ok: true, value: r.doc } : { ok: false, error: r.error };
      },
      openPath: async (p) => {
        opened.push(p);
        return { ok: true, value: 'doc-1' };
      },
    });
    const list = await svc.list();
    expect(list.map((t) => t.id)).toEqual(['message-handler', 'state-machine', 'worker']);
    expect(list[1].params).toEqual([{ key: 'name', label: 'Project name', default: 'State Machine' }]);
    const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lf-tpl-')), 'Bench SM');
    const r = await svc.create('state-machine', folder, { name: 'Bench SM' });
    expect(r).toEqual({ projectPath: path.join(folder, 'Bench SM.lfproj'), docId: 'doc-1' });
    expect(opened).toEqual([r.projectPath, path.join(folder, 'Main.lfp')]);
    await expect(svc.create('state-machine', folder, {})).rejects.toThrow(/is not empty/);
    await expect(svc.create('nope', folder, {})).rejects.toThrow(/no template "nope"/);
    await expect(svc.create('worker', 'relative/dir', {})).rejects.toThrow(/Choose a folder/);
    expect(svc.defaultDir()).toBe('/Users/me/Documents/LabFlow');
  });
});

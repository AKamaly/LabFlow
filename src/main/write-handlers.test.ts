// The renderer-named write handlers refuse a path outside the project, the folders of open
// programs, and the paths the user picked in a dialog.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...a: unknown[]) => unknown>();
const picked: { file: string | null } = { file: null };
vi.mock('electron', () => ({
  ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => handlers.set(ch, fn) },
  dialog: { showSaveDialog: async () => (picked.file ? { canceled: false, filePath: picked.file } : { canceled: true }) },
}));
import { registerAll } from '../engine/nodes';
import { NodeRegistry } from '../engine/registry';
import { IPC } from '../shared/ipc';
import { newClass } from '../shared/model/classdoc';
import { newTypeDef } from '../shared/model/typedef';
import { DocStore } from '../shared/store/doc-store';
import { starterControl } from '../renderer/panel/composite/samples';
import { classService, registerClassIpc } from './class-ipc';
import { controlService, registerControlIpc } from './control-ipc';
import { typedefService, registerTypedefIpc } from './typedef-ipc';
import { makeWriteGuard } from './write-guard';

const reg = new NodeRegistry();
registerAll(reg);

function setup() {
  handlers.clear();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-wg-'));
  const proj = path.join(root, 'proj');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(proj);
  fs.mkdirSync(outside);
  const projectPath = path.join(proj, 'P.lfproj');
  const guard = makeWriteGuard({ projectPath: () => projectPath, openPaths: () => [] });
  const project = () => ({ path: projectPath, doc: { format: 'labflow.project' as const, version: 1 as const, name: 'P', programs: [], instruments: [] } });
  registerTypedefIpc(typedefService(new DocStore()), () => null, guard);
  registerControlIpc(controlService(() => projectPath), () => null, () => projectPath, guard);
  registerClassIpc(classService({ registry: reg, project, setProject: async (d) => d }), () => null, project, guard);
  const call = (ch: string, ...a: unknown[]) => handlers.get(ch)!({}, ...a) as Promise<{ ok: boolean; error?: string }>;
  return { proj, outside, call };
}

describe('renderer-named writes stay in the project', () => {
  it('typedef:apply, control:save, class:save and class:newMethod refuse a path outside', async () => {
    const { outside, call } = setup();
    const td = newTypeDef('T', { k: 'f64' });
    const targets: [string, unknown[]][] = [
      [IPC.typedefApply, [path.join(outside, 'T.lftype'), td, td]],
      [IPC.controlSave, [path.join(outside, 'C.lfcontrol'), starterControl('C')]],
      [IPC.classSave, [path.join(outside, 'K.lfclass'), newClass('K')]],
      [IPC.classNewMethod, [path.join(outside, 'K.lfclass'), newClass('K'), 'Go', false]],
    ];
    for (const [ch, args] of targets) {
      const r = await call(ch, ...args);
      expect(r.ok, ch).toBe(false);
      expect(r.error).toContain('outside the project');
    }
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it('writes inside the project, and where the user picked in a Save dialog', async () => {
    const { proj, outside, call } = setup();
    const td = newTypeDef('T', { k: 'f64' });
    expect((await call(IPC.typedefApply, path.join(proj, 'T.lftype'), td, td)).ok).toBe(true);
    picked.file = path.join(outside, 'New');
    const r = await call(IPC.controlNew) as { ok: boolean; value?: { path: string } };
    expect(r.value?.path).toBe(path.join(outside, 'New.lfcontrol'));
    expect((await call(IPC.controlSave, r.value!.path, starterControl('New'))).ok).toBe(true);
    picked.file = null;
  });
});

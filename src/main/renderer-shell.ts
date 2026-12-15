// Fix wave (renderer). Two things main does for the renderer's shell, hooked in with one line in index.ts:
// - C1: an unsaved Class Editor or Type editor sheet lives in the renderer, not in the DocStore. The renderer says when
//   one is dirty; close and quit then ask the renderer first (it shows Save / Don't Save / Cancel and replies), and
//   only then ask about the open programs. Cancel stops the close or quit.
// - I11: Edit > Create Subprogram from Selection runs the shared model function with the compiler's port types,
//   replaces the frame in one undo step and opens the new program unsaved beside the caller.
import { existsSync } from 'node:fs';
import { ipcMain, type BrowserWindow } from 'electron';
import { describePorts } from '../engine/compile';
import { IPC, type LfResult, type ShellEvent } from '../shared/ipc';
import { resolveFrame } from '../shared/model/apply';
import { parentDir, resolvePath } from '../shared/model/paths';
import { createSubprogramFromSelection } from '../shared/model/subprogram';
import type { FramePath } from '../shared/model/types';
import type { ShellContext } from './ipc-handlers';
import { runContext } from './run-context';
import { t } from '../shared/i18n';

/** Tracks the renderer's dirty sheet and asks it to answer before close or quit. */
export function sheetGuard(deps: { send(e: ShellEvent): boolean }) {
  let dirty = false;
  let seq = 0;
  const waiting = new Map<string, (ok: boolean) => void>();
  return {
    setDirty(d: boolean): void {
      dirty = d;
    },
    isDirty: () => dirty,
    answered(reqId: string, ok: boolean): void {
      const done = waiting.get(reqId);
      waiting.delete(reqId);
      if (ok) dirty = false;
      done?.(ok);
    },
    /** The renderer went away (crash or reload): nothing is left to ask about. */
    reset(): void {
      dirty = false;
      for (const done of waiting.values()) done(true);
      waiting.clear();
    },
    /** Resolves true when there is no dirty sheet or the user saved or discarded it; false on Cancel. */
    ask(): Promise<boolean> {
      if (!dirty) return Promise.resolve(true);
      const reqId = `s${++seq}`;
      return new Promise<boolean>((resolve) => {
        waiting.set(reqId, resolve);
        if (!deps.send({ t: 'closeSheet', reqId })) {
          waiting.delete(reqId);
          dirty = false;
          resolve(true);
        }
      });
    },
  };
}

type SubprogramShell = Pick<ShellContext, 'store' | 'registry' | 'keyOf' | 'resolver' | 'project' | 'openRecovered' | 'openIds'>;

/** Create Subprogram from Selection, on main's DocStore. Throws with a message for the user. */
export function subprogramService(shell: SubprogramShell, fileExists: (p: string) => boolean = existsSync) {
  return (docId: string, frame: FramePath, ids: string[], name: string): { childId: string; path: string } => {
    const parentPath = shell.store.pathOf(docId);
    if (!parentPath) throw new Error(t('subprogram.saveFirst'));
    const clean = name.replace(/[/\\:*?"<>|]/g, '-').trim();
    if (!clean) throw new Error(t('subprogram.nameIt'));
    const file = `${clean}.lfp`;
    // Beside the caller, in the caller's own separators (a Windows path stays 'C:\...\Calc.lfp').
    const childPath = resolvePath(parentDir(parentPath), file);
    if (fileExists(childPath) || shell.openIds().some((id) => shell.store.pathOf(id) === childPath)) {
      throw new Error(t('subprogram.exists', { file }));
    }
    const ctx = runContext(shell.resolver(), shell.registry, shell.project());
    const made = createSubprogramFromSelection(shell.store.get(docId), frame, ids, clean, file,
      describePorts(shell.keyOf(docId), ctx.getDoc, shell.registry, ctx.options));
    shell.store.apply(docId, [{ op: 'replaceDiagram', frame, diagram: resolveFrame(made.parent.diagram, frame) }],
      { label: `Make subprogram ${clean}`, source: 'user' });
    const childId = shell.openRecovered(made.child, childPath);
    return { childId, path: childPath };
  };
}

/** Registers both. Wraps `shell.closeAll` so the window close and quit prompts include a dirty sheet. */
export function setupRendererShell(shell: ShellContext, getWindow: () => BrowserWindow | null): void {
  const guard = sheetGuard({
    send: (e) => {
      const w = getWindow();
      if (!w || w.isDestroyed() || w.webContents.isDestroyed()) return false;
      w.webContents.once('render-process-gone', () => guard.reset());
      w.webContents.send(IPC.shellEvent, e);
      return true;
    },
  });
  ipcMain.on(IPC.sheetDirty, (_e, dirty: unknown) => guard.setDirty(!!dirty));
  ipcMain.on(IPC.sheetClosed, (_e, reqId: unknown, ok: unknown) => guard.answered(String(reqId), !!ok));
  const closeDocs = shell.closeAll;
  shell.closeAll = async () => (await guard.ask()) && closeDocs();

  const create = subprogramService(shell);
  ipcMain.handle(IPC.docCreateSubprogram, (_e, docId: string, frame: string, ids: string[], name: string)
    : LfResult<{ childId: string; path: string }> => {
    try {
      return { ok: true, value: create(String(docId), String(frame), Array.isArray(ids) ? ids.map(String) : [], String(name)) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

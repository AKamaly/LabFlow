// Shell integration 3 (I18): composite control files (.lfcontrol) in the shell. The Control Palette lists the
// project's control files, the Panel loads them to draw composite items, and File > New Control writes a starter.
import fs from 'node:fs';
import { t } from '../shared/i18n';
import { basename, dirname, join, relative } from 'node:path';
import { dialog, ipcMain, type BrowserWindow } from 'electron';
import { IPC, type LfResult } from '../shared/ipc';
import { CONTROL_EXT, parseControl, serializeControl, type ControlDoc } from '../renderer/panel/composite/control-file';
import { starterControl } from '../renderer/panel/composite/samples';
import { readText, writeAtomic } from './files';
import type { WriteGuard } from './write-guard';

export interface ControlListEntry { path: string; name: string }

const SKIP = new Set(['node_modules', '.git', 'out', 'dist']);

/** Every .lfcontrol under `dir` (three folders deep), with paths relative to `dir`, sorted by name. */
export async function listControls(dir: string, depth = 3): Promise<ControlListEntry[]> {
  const out: ControlListEntry[] = [];
  const walk = async (d: string, left: number): Promise<void> => {
    const entries = await fs.promises.readdir(d, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (left > 0 && !e.name.endsWith('.lftpl')) await walk(p, left - 1);
      } else if (e.name.endsWith(CONTROL_EXT)) {
        const parsed = parseControl(await readText(p).catch(() => ''));
        out.push({ path: relative(dir, p).split('\\').join('/'), name: parsed.ok ? parsed.doc.name : basename(p, CONTROL_EXT) });
      }
    }
  };
  await walk(dir, depth);
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}

export function controlService(projectPath: () => string | null) {
  return {
    async list(): Promise<ControlListEntry[]> {
      const p = projectPath();
      return p ? listControls(dirname(p)) : [];
    },
    async read(path: string): Promise<ControlDoc> {
      const r = parseControl(await readText(path));
      if (!r.ok) throw new Error(`${basename(path)}: ${r.error}`);
      return r.doc;
    },
    async save(path: string, doc: ControlDoc): Promise<void> {
      if (!path.endsWith(CONTROL_EXT)) throw new Error(`A control file ends in ${CONTROL_EXT}.`);
      const checked = parseControl(serializeControl(doc));
      if (!checked.ok) throw new Error(checked.error);
      await writeAtomic(path, serializeControl(checked.doc));
    },
    /** Writes a starter control (one number on its face) and returns its path and doc. */
    async create(path: string): Promise<{ path: string; doc: ControlDoc }> {
      const file = path.endsWith(CONTROL_EXT) ? path : `${path}${CONTROL_EXT}`;
      const doc = starterControl(basename(file, CONTROL_EXT) || 'Control');
      await writeAtomic(file, serializeControl(doc));
      return { path: file, doc };
    },
  };
}

/** `guard`: Save writes only inside the project, beside an open program, or where a dialog said. */
export function registerControlIpc(svc: ReturnType<typeof controlService>, getWindow: () => BrowserWindow | null, projectPath: () => string | null,
  guard: WriteGuard): void {
  const wrap = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (_e: unknown, ...a: A): Promise<LfResult<R>> => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
  ipcMain.handle(IPC.controlList, wrap(() => svc.list()));
  ipcMain.handle(IPC.controlRead, wrap((p: string) => svc.read(String(p))));
  ipcMain.handle(IPC.controlSave, wrap(async (p: string, doc: ControlDoc) => svc.save(guard.check(String(p), CONTROL_EXT), doc)));
  ipcMain.handle(IPC.controlNew, wrap(async () => {
    const w = getWindow();
    const proj = projectPath();
    const opts = { title: t('dialog.newControl'), defaultPath: proj ? join(dirname(proj), `Control${CONTROL_EXT}`) : `Control${CONTROL_EXT}`,
      filters: [{ name: t('dialog.filterControl'), extensions: ['lfcontrol'] }] };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    guard.grant(r.filePath.endsWith(CONTROL_EXT) ? r.filePath : `${r.filePath}${CONTROL_EXT}`);
    return svc.create(r.filePath);
  }));
}

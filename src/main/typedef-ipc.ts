// Shell integration 2 (I22): typedef files (.lftype) in the shell. File > New Type writes a new one and opens the
// editor; Apply saves it and pushes the change into every open program that uses it (one undo step per program).
import { basename } from 'node:path';
import { t } from '../shared/i18n';
import { dialog, ipcMain, type BrowserWindow } from 'electron';
import { IPC, type LfResult } from '../shared/ipc';
import { newTypeDef, parseTypeDef, propagateTypedef, serializeTypeDef, type PropagateResult, type TypeDefDoc } from '../shared/model/typedef';
import type { DocStore } from '../shared/store/doc-store';
import { readText, writeAtomic } from './files';
import { makeTypeLoader } from './run-docs';
import type { WriteGuard } from './write-guard';

const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

export function typedefService(store: DocStore) {
  return {
    async create(path: string): Promise<{ path: string; doc: TypeDefDoc }> {
      const name = basename(path).replace(/\.lftype$/i, '') || 'Type';
      const doc = newTypeDef(name, { k: 'f64' });
      await writeAtomic(path, serializeTypeDef(doc));
      return { path, doc };
    },
    async read(path: string): Promise<TypeDefDoc> {
      const r = parseTypeDef(await readText(path));
      if (!r.ok) throw new Error(r.error);
      return r.doc;
    },
    /** Saves the edit, then updates every open program that uses the type. */
    async apply(path: string, before: TypeDefDoc, after: TypeDefDoc): Promise<PropagateResult> {
      const checked = parseTypeDef(serializeTypeDef(after));
      if (!checked.ok) throw new Error(checked.error);
      await writeAtomic(path, serializeTypeDef(checked.doc));
      return propagateTypedef(store, { path, before, after: checked.doc }, { getType: makeTypeLoader() });
    },
  };
}

/** `guard`: Apply writes only inside the project, beside an open program, or where a dialog said. */
export function registerTypedefIpc(svc: ReturnType<typeof typedefService>, getWindow: () => BrowserWindow | null, guard: WriteGuard): void {
  const wrap = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (_e: unknown, ...a: A): Promise<LfResult<R>> => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return fail(e);
    }
  };
  ipcMain.handle(IPC.typedefNew, wrap(async () => {
    const w = getWindow();
    const opts = { title: t('dialog.newType'), defaultPath: 'Type.lftype', filters: [{ name: t('dialog.filterType'), extensions: ['lftype'] }] };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    const file = r.filePath.endsWith('.lftype') ? r.filePath : `${r.filePath}.lftype`;
    guard.grant(file);
    return svc.create(file);
  }));
  ipcMain.handle(IPC.typedefRead, wrap((p: string) => svc.read(String(p))));
  ipcMain.handle(IPC.typedefApply, wrap(async (p: string, before: TypeDefDoc, after: TypeDefDoc) => svc.apply(guard.check(String(p), '.lftype'), before, after)));
}

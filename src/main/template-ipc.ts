// Shell integration 3: File > New from Template. Lists the templates shipped with the app, copies one into a
// new folder with its parameters filled in, then opens the project and its main program.
import { dirname, join } from 'node:path';
import { ipcMain } from 'electron';
import { IPC, type LfResult, type TemplateSummary } from '../shared/ipc';
import type { ProjectDoc } from '../shared/model/types';
import { instantiateTemplate, listTemplates } from './templates';
import { isAbsPath } from '../shared/model/paths';

export interface TemplateServiceDeps {
  /** The folder holding the `*.lftpl` folders. */
  templatesDir: string;
  /** Where the dialog suggests new projects go. */
  defaultDir: string;
  openProject(path: string): Promise<LfResult<ProjectDoc>>;
  openPath(path: string): Promise<LfResult<string>>;
}

export function templateService(d: TemplateServiceDeps) {
  return {
    async list(): Promise<TemplateSummary[]> {
      return (await listTemplates(d.templatesDir)).map((t) => ({ id: t.id, name: t.name, description: t.description, params: t.params }));
    },
    defaultDir: () => d.defaultDir,
    /** Instantiates, then opens the project and its main program (Main.lfp, else the first program). */
    async create(id: string, folder: string, params: Record<string, string>): Promise<{ projectPath: string; docId: string | null }> {
      const t = (await listTemplates(d.templatesDir)).find((x) => x.id === id);
      if (!t) throw new Error(`There is no template "${id}".`);
      // Windows: a dialog gives 'C:\Users\me\Projects'; isAbsPath takes both forms on every platform.
      if (!isAbsPath(folder.trim())) throw new Error('Choose a folder for the new project.');
      const projectPath = await instantiateTemplate(t.dir, folder.trim(), params);
      const opened = await d.openProject(projectPath);
      if (!opened.ok) throw new Error(opened.error);
      const programs = opened.value.programs.filter((p) => p.endsWith('.lfp'));
      const main = programs.find((p) => /(^|\/)main\.lfp$/i.test(p)) ?? programs[0];
      if (!main) return { projectPath, docId: null };
      const doc = await d.openPath(join(dirname(projectPath), main));
      if (!doc.ok) throw new Error(doc.error);
      return { projectPath, docId: doc.value };
    },
  };
}

export function registerTemplateIpc(svc: ReturnType<typeof templateService>): void {
  const wrap = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (_e: unknown, ...a: A): Promise<LfResult<R>> => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
  ipcMain.handle(IPC.templateList, wrap(() => svc.list()));
  ipcMain.handle(IPC.templateDefaultDir, () => svc.defaultDir());
  ipcMain.handle(IPC.templateCreate, wrap((id: string, folder: string, params: Record<string, string>) =>
    svc.create(String(id), String(folder), Object.fromEntries(Object.entries(params ?? {}).map(([k, v]) => [k, String(v)])))));
}

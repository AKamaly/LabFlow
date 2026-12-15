// Shell integration 2 (I20): the Help window, Context Help and the Examples browser get their content from main.
import { join } from 'node:path';
import { ipcMain } from 'electron';
import { IPC, type LfResult } from '../shared/ipc';
import type { ExampleEntry } from '../shared/help/examples';
import { copyExample, listExamples, loadHelpContent, userExamplesDir, type HelpContent } from './help';

export interface HelpDirs {
  /** The folder that holds docs/help, docs/node-reference.md and examples/ (repo in dev, resources packaged). */
  root: string;
  /** Where an opened example is copied: ~/Documents/LabFlow/Examples. */
  userExamples: string;
}

const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

export function helpService(dirs: HelpDirs, openPath: (p: string) => Promise<LfResult<string>>) {
  let content: Promise<HelpContent> | null = null;
  return {
    async content(): Promise<LfResult<HelpContent>> {
      try {
        content ??= loadHelpContent(dirs.root);
        return { ok: true, value: await content };
      } catch (e) {
        content = null;
        return fail(e);
      }
    },
    async examples(): Promise<LfResult<ExampleEntry[]>> {
      try {
        return { ok: true, value: await listExamples(join(dirs.root, 'examples')) };
      } catch (e) {
        return fail(e);
      }
    },
    /** Copies the example (and its subprograms) to the user's folder, then opens the copy. Resolves the doc id. */
    async openExample(entryPath: string): Promise<LfResult<string>> {
      try {
        const copy = await copyExample(join(dirs.root, 'examples'), dirs.userExamples, String(entryPath));
        return await openPath(copy);
      } catch (e) {
        return fail(e);
      }
    },
  };
}

export function registerHelpIpc(svc: ReturnType<typeof helpService>): void {
  ipcMain.handle(IPC.helpContent, () => svc.content());
  ipcMain.handle(IPC.helpExamples, () => svc.examples());
  ipcMain.handle(IPC.helpOpenExample, (_e, p: string) => svc.openExample(p));
}

export { userExamplesDir };

// Main-side tools the shell reaches through window.lf (I4, I5, I6, I8): native file dialogs, crash
// recovery, File > Open Data Log, Tools > Compare Programs, the Git panel, Project > Set Up Git Merge and
// File > Import LabVIEW Project. LabVIEW is a trademark of National Instruments.
import fs from 'node:fs';
import { t } from '../shared/i18n';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, type BrowserWindow } from 'electron';
import { readLog } from '../shared/datalog/reader';
import { snapshotLog } from '../shared/datalog/snapshot';
import { IPC, type LfResult, type RecoveryOffer, type ShellEvent } from '../shared/ipc';
import { parseProgram } from '../shared/model/schema';
import * as git from './git';
import { importLabviewProject } from './import-labview';
import { IMPORT_EXTENSIONS, readPackageLicence } from './import';
import type { ShellContext } from './ipc-handlers';
import { RecoveryStore } from './recovery';
import { readText } from './files';
import { appDataDir } from './app-data';

const ok = <T>(value: T): LfResult<T> => ({ ok: true, value });
const fail = (e: unknown): LfResult<never> => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** True for PNG bytes no larger than 64 MB. */
export function isPng(b: unknown): b is Uint8Array {
  return b instanceof Uint8Array && b.length > 8 && b.length <= 64 * 1024 * 1024 && PNG_MAGIC.every((v, i) => b[i] === v);
}

/** How often dirty docs are written to the recovery folder. */
export const RECOVERY_INTERVAL_MS = 30_000;

/** `<appData>/recovery/` (app-data.ts). Dev and e2e may point LABFLOW_RECOVERY_DIR elsewhere. */
export function recoveryDir(): string {
  const override = !app.isPackaged ? process.env['LABFLOW_RECOVERY_DIR'] : undefined;
  return override ?? join(appDataDir(), 'recovery');
}

export interface ShellTools {
  recovery: RecoveryStore;
  /** Writes every dirty doc to recovery now (the 30 s timer calls this). */
  saveRecovery(): Promise<void>;
  /** Offers what the last session left behind to the renderer. */
  offerRecovery(): Promise<void>;
  stop(): void;
}

export function setupShellTools(shell: ShellContext, getWindow: () => BrowserWindow | null): ShellTools {
  // Recovery ids carry a session stamp, so this session's doc1 never overwrites the last session's doc1.
  const session = Date.now().toString(36);
  const recId = (docId: string) => `${session}-${docId}`;
  const recovery = new RecoveryStore(recoveryDir());
  const sendShell = (e: ShellEvent) => shell.send(IPC.shellEvent, e);
  const win = () => getWindow() ?? undefined;

  const saveRecovery = async () => {
    for (const id of shell.openIds()) {
      if (!shell.store.isDirty(id)) continue;
      await recovery.write(recId(id), shell.store.get(id), shell.store.pathOf(id)).catch(() => undefined);
    }
  };
  shell.onDocEvent((e) => {
    if (e.t === 'saved' || e.t === 'closed') void recovery.clear(recId(e.docId)).catch(() => undefined);
  });
  const timer = setInterval(() => void saveRecovery(), RECOVERY_INTERVAL_MS);
  timer.unref?.();

  /** What earlier sessions left: entries not stamped with this session. */
  const leftovers = async (): Promise<RecoveryOffer[]> =>
    (await recovery.list()).filter((e) => !e.docId.startsWith(`${session}-`));

  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R) =>
    ipcMain.handle(channel, (_e, ...args) => fn(...(args as A)));

  // ---- dialogs ----
  handle(IPC.dialogFile, async (mode: 'open' | 'save' | 'folder', title?: string, filters?: { name: string; extensions: string[] }[]) => {
    const w = win();
    if (mode === 'save') {
      const r = w ? await dialog.showSaveDialog(w, { title, filters }) : await dialog.showSaveDialog({ title, filters });
      return r.canceled || !r.filePath ? null : r.filePath;
    }
    const opts = { title, filters, properties: [mode === 'folder' ? 'openDirectory' as const : 'openFile' as const] };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  handle(IPC.dialogSaveBytes, async (defaultName: string, bytes: Uint8Array): Promise<LfResult<string | null>> => {
    try {
      const w = win();
      const r = w ? await dialog.showSaveDialog(w, { defaultPath: defaultName }) : await dialog.showSaveDialog({ defaultPath: defaultName });
      if (r.canceled || !r.filePath) return ok(null);
      await writeFile(r.filePath, bytes);
      return ok(r.filePath);
    } catch (e) {
      return fail(e);
    }
  });

  // A chart's Copy Image. Only PNG bytes, at most 64 MB, become a clipboard image.
  handle(IPC.captureCopyImage, async (png: Uint8Array): Promise<LfResult<void>> => {
    try {
      if (!isPng(png)) return fail(new Error('Copy Image takes PNG bytes.'));
      if (nativeImage.createFromBuffer(Buffer.from(png)).isEmpty()) return fail(new Error('The image could not be read.'));
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
      return ok(undefined);
    } catch (e) {
      return fail(e);
    }
  });

  // ---- recovery ----
  handle(IPC.recoveryList, () => leftovers());
  handle(IPC.recoveryRestore, async (docId: string): Promise<LfResult<string>> => {
    try {
      const doc = await recovery.read(docId);
      const entry = (await recovery.list()).find((e) => e.docId === docId);
      const id = shell.openRecovered(doc, entry?.path ?? null);
      await recovery.clear(docId);
      return ok(id);
    } catch (e) {
      return fail(e);
    }
  });
  handle(IPC.recoveryDiscard, async (docId: string): Promise<LfResult<void>> => {
    try {
      await recovery.clear(docId);
      return ok(undefined);
    } catch (e) {
      return fail(e);
    }
  });

  // ---- File > Open Data Log ----
  handle(IPC.logOpen, async (path?: string) => {
    try {
      let p = path;
      if (!p) {
        const w = win();
        const opts = { properties: ['openFile' as const], filters: [{ name: t('dialog.filterDataLog'), extensions: ['lflog'] }] };
        const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
        if (r.canceled || !r.filePaths[0]) return ok(null);
        p = r.filePaths[0];
      }
      return ok({ path: p, log: snapshotLog(await readLog(p)) });
    } catch (e) {
      return fail(e);
    }
  });

  // ---- Tools > Compare Programs ----
  const pickProgram = async (title: string): Promise<string | null> => {
    const w = win();
    const opts = { title, properties: ['openFile' as const], filters: [{ name: t('dialog.filterProgram'), extensions: ['lfp'] }] };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  };
  const loadProgram = async (p: string) => {
    const r = parseProgram(await readText(p));
    if (!r.ok) throw new Error(r.error);
    return r.doc;
  };
  handle(IPC.compareOpen, async (docId?: string): Promise<LfResult<boolean>> => {
    try {
      let a;
      let labelA: string;
      if (docId) {
        a = shell.store.get(docId);
        labelA = `${a.name} (open)`;
      } else {
        const pa = await pickProgram(t('dialog.chooseFirstProgram'));
        if (!pa) return ok(false);
        a = await loadProgram(pa);
        labelA = pa;
      }
      const pb = await pickProgram(t('dialog.compareWith', { name: a.name }));
      if (!pb) return ok(false);
      sendShell({ t: 'compare', a, b: await loadProgram(pb), labelA, labelB: pb });
      return ok(true);
    } catch (e) {
      return fail(e);
    }
  });

  // ---- Git (the Git panel, Project > Set Up Git Merge) ----
  const root = async (dir: string) => git.repoRoot(dir);
  handle(IPC.gitStatus, async (dir: string) => (await git.isGitRepo(dir) ? git.status(await root(dir)) : []));
  handle(IPC.gitLog, async (dir: string, path?: string) => (await git.isGitRepo(dir) ? git.log(await root(dir), path) : []));
  handle(IPC.gitStage, async (dir: string, paths: string[]) => git.stage(await root(dir), paths));
  handle(IPC.gitUnstage, async (dir: string, paths: string[]) => git.unstage(await root(dir), paths));
  handle(IPC.gitCommit, async (dir: string, message: string) => {
    await git.commit(await root(dir), message);
  });
  handle(IPC.gitShowFile, async (dir: string, rev: string, path: string) => git.showFile(await root(dir), rev, path));
  handle(IPC.gitIsRepo, (dir: string) => git.isGitRepo(dir));
  handle(IPC.gitSetUpMerge, async (dir: string): Promise<LfResult<void>> => {
    try {
      if (!(await git.isGitRepo(dir))) return fail('This folder is not in a git repository.');
      const cli = join(app.getAppPath(), 'cli', 'lf.mjs');
      if (!fs.existsSync(cli)) return fail('The LabFlow command line tool is not installed with this build.');
      await git.setUpMerge(dir, cli);
      return ok(undefined);
    } catch (e) {
      return fail(e);
    }
  });

  // ---- File > Import LabVIEW Project ----
  handle(IPC.importLabview, async (path?: string) => {
    try {
      let p = path;
      if (!p) {
        const w = win();
        // projects, libraries, classes, controls, VIs, LLBs and packages.
        const opts = { title: t('dialog.importFromLabview'), properties: ['openFile' as const],
          filters: [{ name: t('dialog.filterLabviewFiles'), extensions: IMPORT_EXTENSIONS.map((x) => x.slice(1)) }] };
        const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
        if (r.canceled || !r.filePaths[0]) return ok(null);
        p = r.filePaths[0];
      }
      // A package is imported only after its licence is shown and accepted.
      if (/\.(vip|ogp)$/i.test(p)) {
        const licence = readPackageLicence(new Uint8Array(await fs.promises.readFile(p)));
        const w = win();
        const box = { type: 'question' as const, buttons: [t('dialog.import'), t('common.cancel')], defaultId: 1, cancelId: 1,
          message: t('dialog.packageLicence'), detail: licence.slice(0, 6000) };
        const a = w ? await dialog.showMessageBox(w, box) : await dialog.showMessageBox(box);
        if (a.response !== 0) return ok(null);
      }
      const r = await importLabviewProject(p);
      sendShell({ t: 'imported', programs: r.programs.length, outDir: r.outDir, report: r.reportPath });
      return ok({ programs: r.programs.length, outDir: r.outDir });
    } catch (e) {
      return fail(e);
    }
  });

  return {
    recovery,
    saveRecovery,
    offerRecovery: async () => {
      const entries = await leftovers();
      if (entries.length) sendShell({ t: 'recovery', entries });
    },
    stop: () => clearInterval(timer),
  };
}


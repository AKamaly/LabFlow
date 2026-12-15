// Tools > Build Application (the dialog's main side) and File > Print to PDF.
//
// Build Application runs builder.ts buildApp, which copies the running LabFlow (the .app on macOS, the folder of
// LabFlow.exe on Windows), so it needs one of those and a packaged LabFlow. `buildSupport` says so in
// words before the dialog opens; Linux can add a builder here later and keep the same entry point (tools.buildApp,
// build:support, build:run).
import { dirname, join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell as electronShell, type WebContents } from 'electron';
import { t } from '../shared/i18n';
import { IPC, type BuildSupport, type LfResult } from '../shared/ipc';
import type { ProjectDoc } from '../shared/model/types';
import { buildApp, runCommand, selfAppOf, type AppBuild, type BuildDeps } from './builder';
import { writeAtomic } from './files';
import type { ShellContext } from './ipc-handlers';

const ok = <T>(value: T): LfResult<T> => ({ ok: true, value });
const fail = (e: unknown): LfResult<never> => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

/** Whether Build Application can run on this platform. Only the platform is checked here; the build reports the rest. */
export function buildSupport(platform: NodeJS.Platform): BuildSupport {
  return platform === 'darwin' || platform === 'win32' ? { ok: true } : { ok: false, reason: t('build.macOnly') };
}

/**
 * The LabFlow a build copies. Packaged: the .app bundle this LabFlow runs from, or on Windows the folder of
 * LabFlow.exe. From source there is none, unless dev or e2e names a packaged LabFlow in LABFLOW_BUILD_SELF_APP.
 */
export function selfAppFor(o: { packaged: boolean; appPath: string; override?: string; platform?: NodeJS.Platform; execPath?: string }): string {
  if (!o.packaged) {
    if (o.override) return o.override;
    throw new Error(t('build.needsInstalledApp'));
  }
  return selfAppOf({ platform: o.platform ?? process.platform, execPath: o.execPath ?? process.execPath, appPath: o.appPath, packaged: true });
}

/** Where builds go: `<project folder>/builds`. */
export function buildOutDir(projectPath: string): string {
  return join(dirname(projectPath), 'builds');
}

/** A file name for the PDF: the program's name without characters a file name cannot hold. */
export function pdfFileName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|\0]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${clean || 'LabFlow'}.pdf`;
}

export interface AppShellDeps {
  shell: Pick<ShellContext, 'project' | 'setProject'>;
  getWindow(): BrowserWindow | null;
  /** Tests and e2e: the command runner and the build itself. */
  build?: (project: ProjectDoc, b: AppBuild, outDir: string, deps: BuildDeps) => Promise<string>;
}

export function registerAppShellIpc(d: AppShellDeps): void {
  const handle = <A extends unknown[], R>(channel: string, fn: (sender: WebContents, ...args: A) => Promise<R> | R) =>
    ipcMain.handle(channel, (e, ...args) => fn(e.sender, ...(args as A)));
  const runBuild = d.build ?? buildApp;
  let building = false;

  handle(IPC.buildSupport, () => buildSupport(process.platform));

  handle(IPC.buildSave, async (_s, builds: NonNullable<ProjectDoc['builds']>): Promise<LfResult<ProjectDoc>> => {
    try {
      const p = d.shell.project();
      if (!p) return fail(t('build.openProjectFirst'));
      if (!Array.isArray(builds)) return fail(t('build.openProjectFirst'));
      return ok(await d.shell.setProject({ ...p.doc, builds }));
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.buildRun, async (_s, b: AppBuild): Promise<LfResult<string>> => {
    const support = buildSupport(process.platform);
    if (!support.ok) return fail(support.reason);
    const p = d.shell.project();
    if (!p) return fail(t('build.openProjectFirst'));
    if (building) return fail(t('build.alreadyBuilding'));
    building = true;
    try {
      const selfApp = selfAppFor({ packaged: app.isPackaged, appPath: app.getAppPath(),
        override: !app.isPackaged ? process.env['LABFLOW_BUILD_SELF_APP'] : undefined });
      const out = await runBuild(p.doc, b, buildOutDir(p.path), { selfApp, projectPath: p.path, exec: runCommand, platform: process.platform });
      electronShell.showItemInFolder(out);
      return ok(out);
    } catch (e) {
      return fail(e);
    } finally {
      building = false;
    }
  });

  // File > Print to PDF: the window's current view. Print styles (shell.css @media print) hide the sidebar, docks and
  // palettes, so the page holds the diagram or the panel.
  handle(IPC.printPdf, async (sender, defaultName: string): Promise<LfResult<string | null>> => {
    try {
      const win = BrowserWindow.fromWebContents(sender) ?? d.getWindow();
      if (!win) return fail(t('build.noWindow'));
      const opts = { defaultPath: pdfFileName(String(defaultName ?? '')), filters: [{ name: t('dialog.filterPdf'), extensions: ['pdf'] }] };
      const r = await dialog.showSaveDialog(win, opts);
      if (r.canceled || !r.filePath) return ok(null);
      const path = /\.pdf$/i.test(r.filePath) ? r.filePath : `${r.filePath}.pdf`;
      const data = await win.webContents.printToPDF({ landscape: true, printBackground: true });
      await writeAtomic(path, data);
      return ok(path);
    } catch (e) {
      return fail(e);
    }
  });
}

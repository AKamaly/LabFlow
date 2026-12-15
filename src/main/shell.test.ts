// Main's side of Save As (the program takes the file's name everywhere), projects from File > Open and
// Open Recent, File > Close Project, View > Theme, and the Build Application and Print to PDF helpers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...a: unknown[]) => unknown>();
const picks: { save: string | null; open: string | null } = { save: null, open: null };
const menus: unknown[] = [];
const theme = vi.hoisted(() => ({ themeSource: 'system' }));
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => os.tmpdir(), getAppPath: () => os.tmpdir() },
  BrowserWindow: { fromWebContents: () => null },
  ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => handlers.set(ch, fn) },
  dialog: {
    showSaveDialog: async () => (picks.save ? { canceled: false, filePath: picks.save } : { canceled: true }),
    showOpenDialog: async () => (picks.open ? { canceled: false, filePaths: [picks.open] } : { canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 1 }),
  },
  Menu: { setApplicationMenu: () => undefined, buildFromTemplate: (t: unknown) => (menus.push(t), t) },
  nativeTheme: theme,
  shell: { openPath: async () => '', showItemInFolder: () => undefined },
}));

import { IPC, type DocEvent, type LfResult } from '../shared/ipc';
import { newProgram, serializeProgram, serializeProject } from '../shared/model/schema';
import type { ProjectDoc } from '../shared/model/types';
import { setupShell, nameFromPath, staleUntitledName } from './ipc-handlers';
import { buildOutDir, buildSupport, pdfFileName, selfAppFor } from './app-shell-ipc';

const call = async <T>(ch: string, ...a: unknown[]) => (await handlers.get(ch)!({}, ...a)) as T;
const tick = () => new Promise((r) => setTimeout(r, 20));

function setup() {
  handlers.clear();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-shell-'));
  process.env['LABFLOW_SETTINGS_FILE'] = path.join(dir, 'settings.json');
  const sent: { channel: string; payload: unknown }[] = [];
  const win = { isDestroyed: () => false, webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) } };
  const ctx = setupShell(() => win as never);
  const docEvents = () => sent.filter((s) => s.channel === IPC.docEvent).map((s) => s.payload as DocEvent);
  return { dir, ctx, sent, docEvents };
}

beforeEach(() => {
  picks.save = null;
  picks.open = null;
});

describe('Save As renames the program', () => {
  it('names the program after the new file in the store, the window events, the file and Open Recent', async () => {
    const { dir, ctx, docEvents } = setup();
    const created = await call<LfResult<string>>(IPC.docCreate);
    const docId = created.ok ? created.value : '';
    expect(ctx.store.get(docId).name).toBe('Untitled');
    picks.save = path.join(dir, 'my-first');
    expect(await call<LfResult<string>>(IPC.docSave, docId)).toEqual({ ok: true, value: path.join(dir, 'my-first.lfp') });
    expect(ctx.store.get(docId).name).toBe('my-first');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'my-first.lfp'), 'utf8')).name).toBe('my-first');
    expect(ctx.store.isDirty(docId)).toBe(false);
    // The renderer mirror hears the name change as a patch, then the save.
    const ev = docEvents();
    expect(ev.some((e) => e.t === 'patches' && e.docId === docId && e.patches.some((p) => p.path[0] === 'name' && p.value === 'my-first'))).toBe(true);
    expect(ev.at(-1)).toMatchObject({ t: 'dirty', dirty: false });
    expect(await call<string[]>(IPC.recentList)).toEqual([path.join(dir, 'my-first.lfp')]);

    // Save As again: a second name, and the newest file heads Open Recent.
    picks.save = path.join(dir, 'bench.lfp');
    await call(IPC.docSaveAs, docId);
    expect(ctx.store.get(docId).name).toBe('bench');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'bench.lfp'), 'utf8')).name).toBe('bench');
    expect((await call<string[]>(IPC.recentList))[0]).toBe(path.join(dir, 'bench.lfp'));
  });

  it('a file an older LabFlow saved as "Untitled" opens under its file name', async () => {
    const { dir } = setup();
    const p = path.join(dir, 'old-save.lfp');
    fs.writeFileSync(p, serializeProgram(newProgram('Untitled')));
    const r = await call<LfResult<string>>(IPC.docOpen, p);
    expect(r.ok).toBe(true);
    expect(nameFromPath(p)).toBe('old-save');
    expect(staleUntitledName('Untitled 3', p)).toBe('old-save');
    expect(staleUntitledName('Bench', p)).toBeNull();
  });
});

describe('projects from the File menu', () => {
  function writeProject(dir: string): string {
    fs.writeFileSync(path.join(dir, 'main.lfp'), serializeProgram(newProgram('main')));
    const doc: ProjectDoc = { format: 'labflow.project', version: 1, name: 'Bench', programs: ['main.lfp'], instruments: [] };
    const p = path.join(dir, 'Bench.lfproj');
    fs.writeFileSync(p, serializeProject(doc));
    return p;
  }

  it('File > Open takes a project file, opens it as the project and lists it in Open Recent', async () => {
    const { dir, ctx } = setup();
    const proj = writeProject(dir);
    picks.open = proj;
    expect(await call(IPC.docOpen)).toEqual({ ok: true, value: null });
    expect(ctx.project()?.path).toBe(proj);
    expect(await call<string[]>(IPC.recentList)).toEqual([proj]);
  });

  it('Close Project closes the project and its open programs; other programs stay open', async () => {
    const { dir, ctx, docEvents } = setup();
    const proj = writeProject(dir);
    await call(IPC.projectOpen, proj);
    const inProject = await call<LfResult<string>>(IPC.docOpen, path.join(dir, 'main.lfp'));
    const other = await call<LfResult<string>>(IPC.docCreate);
    expect(await call(IPC.projectClose)).toEqual({ ok: true, value: true });
    expect(ctx.project()).toBeNull();
    expect(ctx.openIds()).toEqual([other.ok ? other.value : '']);
    expect(docEvents()).toContainEqual({ t: 'closed', docId: inProject.ok ? inProject.value : '' });
    expect(docEvents().at(-1)).toEqual({ t: 'project', project: null, path: null });
    // With no project, Close Project is a no-op.
    expect(await call(IPC.projectClose)).toEqual({ ok: true, value: true });
  });
});

describe('View > Theme', () => {
  it('applies the saved theme at start and saves a new pick', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-shell-theme-'));
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ recentFiles: [], theme: 'dark' }));
    setup2(dir);
    await vi.waitFor(() => expect(theme.themeSource).toBe('dark'), { timeout: 3000 });
    const viewMenu = (menus.at(-1) as { label: string; submenu: { label: string; submenu?: { checked?: boolean; label: string; click?: () => void }[] }[] }[])
      .find((m) => m.label === 'View')!;
    const items = viewMenu.submenu.find((i) => i.label === 'Theme')!.submenu!;
    expect(items.find((i) => i.checked)?.label).toBe('Dark');
    items.find((i) => i.label === 'Light')!.click!();
    // The pick is saved asynchronously; a slow CI runner needs more than one tick.
    await vi.waitFor(() => {
      expect(theme.themeSource).toBe('light');
      expect(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).theme).toBe('light');
    }, { timeout: 3000 });
  });

  function setup2(dir: string) {
    handlers.clear();
    process.env['LABFLOW_SETTINGS_FILE'] = path.join(dir, 'settings.json');
    setupShell(() => null);
  }
});

describe('Build Application and Print to PDF helpers', () => {
  it('Build Application runs on the Mac and Windows and says why on Linux', () => {
    expect(buildSupport('darwin')).toEqual({ ok: true });
    expect(buildSupport('win32')).toEqual({ ok: true });
    const s = buildSupport('linux');
    expect(s.ok).toBe(false);
    expect(!s.ok && s.reason).toMatch(/Linux/);
  });

  it('copies the packaged app, or in a run from source only the app dev names', () => {
    expect(selfAppFor({ packaged: true, appPath: '/Applications/LabFlow.app/Contents/Resources/app.asar', platform: 'darwin' })).toBe('/Applications/LabFlow.app');
    // Windows: the folder of LabFlow.exe, wherever app.asar is.
    expect(selfAppFor({ packaged: true, appPath: 'C:\\Apps\\LabFlow\\resources\\app.asar', platform: 'win32', execPath: 'C:\\Apps\\LabFlow\\LabFlow.exe' }))
      .toBe('C:\\Apps\\LabFlow');
    expect(() => selfAppFor({ packaged: false, appPath: '/src/labflow' })).toThrow(/installed LabFlow/);
    expect(selfAppFor({ packaged: false, appPath: '/src/labflow', override: '/tmp/LabFlow.app' })).toBe('/tmp/LabFlow.app');
    expect(buildOutDir('/w/Bench/Bench.lfproj')).toBe(path.join('/w/Bench', 'builds'));
  });

  it('names the PDF after the program, without characters a file name cannot hold', () => {
    expect(pdfFileName('Bench: run 2/3')).toBe('Bench run 2 3.pdf');
    expect(pdfFileName('  ')).toBe('LabFlow.pdf');
  });
});

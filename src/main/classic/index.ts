// The Classic layout in main. The renderer opens each program's panel and diagram windows with
// window.open (so they share its stores, runs and debug state); main allows only Classic frame names, places the
// windows, links them for Cmd+E, tiles them, routes their menu commands to the opener, and closes them with the
// program. The Layout setting lives in settings.json.
//
// Hook points in shared files:
//   src/main/index.ts     setupClassic(shell), getWindow -> classicOwner(...), window open handler -> classicWindowOpen
//   src/main/menu.ts      addMenuHook / applyMenuHooks
import { app, BrowserWindow, ipcMain, screen, type HandlerDetails, type WebContents, type WindowOpenHandlerResponse } from 'electron';
import { CLASSIC_IPC, DEFAULT_LAYOUT, isLayout, parseClassicFrame, type ClassicEvent, type ClassicWindowAction, type Layout } from '../../shared/classic';
import type { ShellContext } from '../ipc-handlers';
import { addMenuHook } from '../menu';
import { SettingsStore } from '../settings';
import { readLayout, writeLayout } from './layout';
import { classicMenu } from './menu';
import { ClassicWindows, initialBounds } from './windows';
import { t } from '../../shared/i18n';

const windows = new ClassicWindows<BrowserWindow>();
/** The program of the Classic window focused last, for Tile Left and Right from the main window. */
let lastDoc: string | null = null;
/** The Layout setting as main last read or wrote it (Window > Tile Left and Right shows only in Classic). */
let layoutNow: Layout = DEFAULT_LAYOUT;

function send(win: BrowserWindow | null | undefined, e: ClassicEvent): void {
  if (win && !win.isDestroyed()) win.webContents.send(CLASSIC_IPC.event, e);
}

function workAreaOf(win: BrowserWindow | null): Electron.Rectangle {
  return (win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()).workArea;
}

/** The window a menu click came from: Electron passes the focused window; fall back to asking. */
function fromMenu(win: unknown): BrowserWindow | null {
  return win instanceof BrowserWindow ? win : BrowserWindow.getFocusedWindow();
}

function tileFocused(from: unknown): void {
  const win = fromMenu(from);
  const docId = (win && windows.infoOf(win)?.docId) ?? lastDoc;
  if (docId) windows.tile(docId, workAreaOf(win));
}

function toggleFocused(from: unknown): boolean {
  const win = fromMenu(from);
  if (!win) return false;
  const r = windows.toggle(win);
  if (!r) return false;
  if (!r.ok) send(windows.ownerOf(win), { t: 'open', ...r.open });
  return true;
}

// Registered at import, before the first menu is built.
addMenuHook((t) => classicMenu(t, { platform: process.platform, toggle: toggleFocused, tile: tileFocused, classicOn: () => layoutNow === 'classic' }));

/** The window menu commands and doc events go to: a Classic window's opener, else the window itself. */
export function classicOwner(win: BrowserWindow | null): BrowserWindow | null {
  return win ? windows.ownerOf(win) : null;
}

/** Allows window.open for Classic frame names on about:blank only; null for everything else (deny). */
export function classicWindowOpen(details: HandlerDetails): WindowOpenHandlerResponse | null {
  const f = parseClassicFrame(details.frameName);
  if (!f || details.url !== 'about:blank') return null;
  const b = initialBounds(f.surface, screen.getPrimaryDisplay().workArea);
  return {
    action: 'allow',
    overrideBrowserWindowOptions: {
      ...b,
      minWidth: 420,
      minHeight: 300,
      title: f.surface === 'panel' ? t('common.panel') : t('common.diagram'),
      titleBarStyle: 'default',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    },
  };
}

function attach(owner: WebContents): void {
  owner.on('did-create-window', (win, details) => {
    const ownerWin = BrowserWindow.fromWebContents(owner);
    if (!ownerWin || !windows.register(details.frameName, win, ownerWin)) return;
    const info = windows.infoOf(win);
    win.on('focus', () => {
      lastDoc = info?.docId ?? lastDoc;
    });
    win.on('close', (e) => {
      const action = windows.closeAction(win);
      if (action === 'allow') return;
      e.preventDefault();
      if (action === 'hide') win.hide();
      else if (info) send(ownerWin, { t: 'closeProgram', docId: info.docId });
    });
    win.on('closed', () => windows.unregister(win));
    // Navigation and further windows stay denied (src/main/index.ts applies to every web contents).
    if (!ownedOwners.has(ownerWin.id)) {
      ownedOwners.add(ownerWin.id);
      ownerWin.once('closed', () => {
        ownedOwners.delete(ownerWin.id);
        windows.closeAll(ownerWin);
      });
    }
  });
}
const ownedOwners = new Set<number>();

export function setupClassic(shell: ShellContext): void {
  // Dev and e2e only: LABFLOW_SETTINGS_FILE keeps test runs out of the user's settings (as ipc-handlers does).
  const settingsFile = !app.isPackaged ? process.env['LABFLOW_SETTINGS_FILE'] : undefined;
  const store = new SettingsStore(settingsFile || undefined);

  const noteLayout = (l: Layout) => {
    if (l === layoutNow) return;
    layoutNow = l;
    void shell.rebuildMenu?.();
  };
  void readLayout(store).then(noteLayout, () => undefined);
  ipcMain.handle(CLASSIC_IPC.getLayout, () => readLayout(store));
  ipcMain.handle(CLASSIC_IPC.setLayout, async (_e, layout: unknown): Promise<Layout> => {
    if (!isLayout(layout)) throw new Error(`Unknown layout "${String(layout)}".`);
    await writeLayout(store, layout);
    noteLayout(layout);
    if (layout === 'labflow') windows.closeAll();
    for (const w of BrowserWindow.getAllWindows()) if (!windows.infoOf(w)) send(w, { t: 'layout', layout });
    return layout;
  });
  ipcMain.handle(CLASSIC_IPC.window, (e, a: ClassicWindowAction): boolean => {
    if (a.t === 'show') return windows.show(a.docId, a.surface);
    if (a.t === 'close') {
      const had = windows.docIds().includes(a.docId);
      windows.closeProgram(a.docId);
      return had;
    }
    return windows.tile(a.docId, workAreaOf(BrowserWindow.fromWebContents(e.sender)));
  });

  for (const wc of BrowserWindow.getAllWindows().map((w) => w.webContents)) attach(wc);
  app.on('web-contents-created', (_e, wc) => attach(wc));
  shell.onDocEvent((e) => {
    if (e.t === 'closed') windows.closeProgram(e.docId);
  });
}

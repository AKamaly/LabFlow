import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session, shell as electronShell, type WebContents } from 'electron';
import { registerTestFlowLinks } from './testflow-links';
import { migrateDbSecrets, SecretStore } from '../io/db/secrets';
import { t } from '../shared/i18n';
import { writeAtomic } from './files';
import { appUrlMatcher, installIpcGuard, isTrustedSender, type IpcMainLike } from './ipc-guard';
import { allowPermission, allowPermissionCheck } from './permissions';
import { makeRunGuard } from './run-guard';
import { claimSingleInstance, focusWindow } from './single-instance';
import { makeWriteGuard } from './write-guard';
import { IPC, type ShellEvent } from '../shared/ipc';
import { helpService, registerHelpIpc, userExamplesDir } from './help-ipc';
import { registerTypedefIpc, typedefService } from './typedef-ipc';
import { ENGINE_SAFE_MODE_MESSAGE, EngineHost } from './engine-host';
import { setupShell } from './ipc-handlers';
import { printToPdf } from './report-pdf';
import { createRunHost, registerRunIpc } from './run-host';
import { runSecrets } from './run-secrets';
import { registerPackScheme, setupPacks } from './packs-wiring';
import { SettingsStore } from './settings';
import { instrumentService, registerProjectIpc } from './project-ipc';
import { projectTools, registerProjectToolsIpc } from './project-tools';
import { setupShellTools } from './shell-tools';
import { registerAppShellIpc } from './app-shell-ipc';
import { bundledExamplesDir, firstRun } from './first-run';
import { detectRuntime, installRuntime, lockMenu, RUNTIME_HASH, type RuntimeMode } from './runtime-mode';
import { classicOwner, classicWindowOpen, setupClassic } from './classic';
import { setupI18n } from './i18n';
import { defaultSettingsPath } from './settings';
import os from 'node:os';
import { mkdtempSync } from 'node:fs';
import { closeAllBridges } from '../io/lvbridge';
import { bridgeTokenService, registerBridgeIpc } from './bridge-ipc';
import { PythonSettings, registerPythonIpc } from './python-settings';
import { controlService, registerControlIpc } from './control-ipc';
import { testDataDir } from './test-dirs';
import { classService, registerClassIpc } from './class-ipc';
import { registerTemplateIpc, templateService } from './template-ipc';
import { builtInTemplatesDir } from './templates';
import { setupRendererShell } from './renderer-shell';   // fix wave (renderer) hook
import { titlebarCss, windowChrome } from './window-chrome';
import { docPathsFromArgv, docQueue, openDocs, type DocOpener } from './open-files';
import { setupDiagnostics } from './diagnostics-wiring';   // Log file, error handlers, engine heap cap
import { setupUpdater } from './updater';

// Only the top frame of a LabFlow window may call main. Installed before any channel registers.
const mainWindows = new Set<BrowserWindow>();
const appUrl = appUrlMatcher({
  rendererIndexUrl: pathToFileURL(join(__dirname, '../renderer/index.html')).href,
  devUrl: !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined,
});
const windowKind = (sender: unknown): 'main' | 'classic' | null => {
  const win = BrowserWindow.fromWebContents(sender as WebContents);
  if (!win) return null;
  if (mainWindows.has(win)) return 'main';
  const owner = classicOwner(win);
  return owner && owner !== win && mainWindows.has(owner) ? 'classic' : null;
};
installIpcGuard(ipcMain as unknown as IpcMainLike, (e) => isTrustedSender(e, { windowKind, appUrl }));

// Shell integration: the engine, runs, tools, and the unsaved-changes prompts on close and quit.
// A crash loop (a pack that kills the engine at load) turns packs off, then stops with a plain message.
// The log starts first, so everything after it (the engine's output too) lands in Help > Show Log Folder.
const diagnostics = setupDiagnostics();
const engine = new EngineHost({
  ...diagnostics,
  onCrashLoop: (m) => void dialog.showMessageBox({ type: 'warning', message: 'LabFlow',
    detail: m === ENGINE_SAFE_MODE_MESSAGE ? t('dialog.engineSafeMode') : t('dialog.engineBroken') }),
});
// Runtime mode: a built app, or --lf-runtime <dir>, shows only its main program's panel.
let runtime: RuntimeMode | null = null;
try {
  runtime = detectRuntime({ argv: process.argv, resourcesPath: process.resourcesPath, packaged: app.isPackaged });
} catch (e) {
  dialog.showErrorBox('LabFlow', e instanceof Error ? e.message : String(e));
  app.exit(1);
}
// The editor's own data folder: secrets stay there even for a built app.
const editorUserData = app.getPath('userData');
// A built app keeps its Chromium data and its single-instance lock apart from LabFlow's.
if (runtime) app.setPath('userData', join(app.getPath('appData'), 'LabFlow Apps', (runtime.manifest.bundleId || runtime.manifest.name).replace(/[^\w.-]+/g, '-')));
// Programs and projects the system hands over (a Windows file association puts the path on the
// command line; macOS sends open-file). They wait in docs until the main window has loaded.
let docOpener: DocOpener | null = null;
const docs = docQueue((paths) => { if (docOpener && !runtime) void openDocs(paths, docOpener); });
app.on('open-file', (e, p) => {
  e.preventDefault();
  docs.add([p]);
});
// Windows: the taskbar groups LabFlow's windows and notifications under the installer's app id.
if (process.platform === 'win32') app.setAppUserModelId(runtime?.manifest.bundleId || 'com.testflowinc.labflow');
// E2e runs (a test settings file) keep Chromium's storage (remembered UI state lives in
// localStorage) in a fresh folder, so one spec's choices never carry into the next launch.
if (!app.isPackaged && process.env['LABFLOW_SETTINGS_FILE']) app.setPath('sessionData', mkdtempSync(join(os.tmpdir(), 'lf-e2e-session-')));
// One LabFlow at a time. e2e runs (a test settings file) start many in a row, so they skip it.
// A second launch hands its files (a double-clicked .lfp on Windows) to this one.
const singleInstance = app.isPackaged || !process.env['LABFLOW_SETTINGS_FILE'];
if (singleInstance && !claimSingleInstance(app, (argv, cwd) => {
  focusWindow([...mainWindows][0]);
  docs.add(docPathsFromArgv(argv, { cwd }));
})) process.exit(0);
let quitting = false;   // set once every dirty doc has been answered
let closeAll: (() => Promise<boolean>) | null = null;
// Runs whose event structure handles the panel's close get panelClose instead of a closing window.
let panelCloseRuns: (() => { runId: string; root: string }[]) | null = null;

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'LabFlow',
    // HiddenInset on macOS; the system frame (buttons and menu bar) on Windows and Linux.
    ...windowChrome(process.platform),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindows.add(win);
  win.once('closed', () => mainWindows.delete(win));

  win.once('ready-to-show', () => win.show());
  const chromeCss = titlebarCss(process.platform);
  if (chromeCss) win.webContents.on('dom-ready', () => void win.webContents.insertCSS(chromeCss));
  // The engine's MessagePort goes to the renderer on every load (a reload makes a new preload).
  win.webContents.on('did-finish-load', () => engine.connectRenderer(win.webContents));
  // Save / Don't Save / Cancel for every dirty doc before the window closes.
  let answered = false;
  win.on('close', (e) => {
    const handled = !quitting ? panelCloseRuns?.() ?? [] : [];
    if (handled.length) {
      e.preventDefault();
      for (const r of handled) engine.request({ t: 'uiEvent', runId: r.runId, program: r.root, callPath: '', itemId: 'panel', type: 'panelClose' });
      return;
    }
    if (answered || quitting || !closeAll) return;
    e.preventDefault();
    void closeAll().then((ok) => {
      if (!ok) return;
      answered = true;
      win.close();
    }, (err: unknown) => void dialog.showMessageBox({ type: 'warning', message: t('dialog.couldNotClose'), detail: err instanceof Error ? err.message : String(err) }));
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) {
    void win.loadURL(runtime ? `${devUrl}#${RUNTIME_HASH}` : devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), runtime ? { hash: RUNTIME_HASH } : undefined);
  }
  return win;
}

// Deny every navigation and every new window, for all web contents.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event) => event.preventDefault());
  // Classic panel and diagram windows (about:blank, lf-classic:* frame names) are the only exception.
  contents.setWindowOpenHandler((details) => classicWindowOpen(details) ?? { action: 'deny' });
});

ipcMain.handle(IPC.appVersion, () => app.getVersion());
// The TestFlow Agent button, Sign in and Sign up: fixed https URLs in main, never ones the renderer supplies.
registerTestFlowLinks(ipcMain, electronShell);

// I17: lfpack:// serves pack control components; it must be privileged before the app is ready.
registerPackScheme();

/** Dev and e2e only: LABFLOW_SETTINGS_FILE keeps test runs out of the user's settings (as in ipc-handlers). */
function settingsFileForTests(): string | undefined {
  return !app.isPackaged ? process.env['LABFLOW_SETTINGS_FILE'] : undefined;
}

app.setAboutPanelOptions({
  applicationName: 'LabFlow',
  applicationVersion: app.getVersion(),
  copyright: '© 2026 TestFlow Technologies Inc.',
});

void app.whenReady().then(() => {
  // In dev the bundle has no icon yet, so set the dock icon from the build folder.
  if (!app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'build/icon.png'));
  // Deny every web permission except the camera, for the main window's app page.
  const isMain = (wc: WebContents | null) => { const w = wc ? BrowserWindow.fromWebContents(wc) : null; return !!w && mainWindows.has(w); };
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const d = details as { requestingUrl?: string; isMainFrame?: boolean; mediaTypes?: string[] };
    callback(allowPermission({ permission, url: d.requestingUrl ?? '', topFrame: d.isMainFrame !== false, mainWindow: isMain(wc),
      ...(d.mediaTypes ? { mediaTypes: d.mediaTypes } : {}) }, appUrl));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin, details) =>
    allowPermissionCheck({ permission, url: (details as { requestingUrl?: string }).requestingUrl ?? requestingOrigin, topFrame: true, mainWindow: isMain(wc) }, appUrl));
  // A focused Classic window hands menu commands and events to the window that opened it.
  const getWindow = () => classicOwner(BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null);
  // The UI language is set before the first menu and window. A change rebuilds the menu and reloads
  // the main windows (Classic child windows close; their programs stay open in main).
  let rebuildMenu: (() => Promise<void>) | undefined;
  setupI18n({
    store: new SettingsStore(settingsFileForTests() || defaultSettingsPath()),
    systemLocale: app.getLocale(),
    override: !app.isPackaged ? process.env['LABFLOW_LOCALE'] : undefined,
    onChange: async () => {
      await rebuildMenu?.();
      for (const w of BrowserWindow.getAllWindows()) if (classicOwner(w) !== w) w.destroy();
      for (const w of BrowserWindow.getAllWindows()) w.webContents.reload();
    },
  });
  const shell = setupShell(getWindow);
  rebuildMenu = shell.rebuildMenu;
  // I17: packs load into every engine process the host starts (registered before the first start).
  const packs = setupPacks({ engine, registry: shell.registry, project: shell.project, getWindow, send: shell.send,
    ...(settingsFileForTests() ? { settings: new SettingsStore(settingsFileForTests()!) } : {}) });
  shell.onDocEvent((e) => {
    if (e.t === 'project' && !engine.busy()) void packs.reload().catch(() => undefined);
  });
  setupClassic(shell);
  setupRendererShell(shell, getWindow);   // fix wave (renderer) hook: dirty sheets on close and quit, Create Subprogram
  // Check for Updates, the daily check, Third-Party Notices. Off in a built app (runtime mode).
  if (!runtime) setupUpdater({ store: new SettingsStore(settingsFileForTests() || defaultSettingsPath()), getWindow, rebuildMenu: () => shell.rebuildMenu?.() ?? Promise.resolve(), runtime: false });
  engine.start();
  // DB passwords and bridge tokens live in the Keychain (safeStorage); each run gets what it needs (I6, I13).
  // Dev and e2e keep secrets in a test folder (shell integration 3).
  const testDir = testDataDir({ packaged: app.isPackaged, env: process.env, tmp: os.tmpdir() });
  const secrets = new SecretStore({ file: join(testDir ?? editorUserData, 'secrets.json'), safeStorage });
  // Passwords once keyed by a bare alias name are moved where no project can reach them.
  try {
    migrateDbSecrets(secrets);
  } catch (e) {
    console.error('Secrets migration:', e);
  }
  // Settings > Python. Each run carries the saved path to Call Python.
  const python = new PythonSettings(new SettingsStore(settingsFileForTests() || defaultSettingsPath()));
  registerPythonIpc(python);
  const runHost = createRunHost(shell, engine, {
    printToPdf: (html, path) => printToPdf(html, path),
    secrets: (docs) => {
      const s = runSecrets(shell.project()?.doc ?? null, docs, secrets);
      return python.current() ? { ...s, pythonPath: python.current() } : s;
    },
    onRunStarted: (r) => {
      shell.send(IPC.shellEvent, { t: 'runStarted', ...r } satisfies ShellEvent);
    },
  });
  registerRunIpc(runHost);
  panelCloseRuns = runHost.panelCloseRuns;
  // A running program is stopped (asked, aborted, waited for) before its tab or window closes, or quit.
  const runGuard = makeRunGuard({
    runHost,
    nameOf: (docId) => { try { return shell.store.get(docId).name; } catch { return docId; } },
    ask: async (p) => {
      // Dev and e2e only: LABFLOW_TEST_DONT_SAVE also answers Stop here, so a test can close a running program.
      if (!app.isPackaged && process.env['LABFLOW_TEST_DONT_SAVE']) return true;
      const opts = { type: 'warning' as const, message: p.message, detail: p.detail, buttons: [p.confirm, t('common.cancel')], defaultId: 0, cancelId: 1 };
      const w = getWindow();
      return (w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)).response === 0;
    },
  });
  shell.setCloseGuard(runGuard);
  // Dev and e2e only: what the run host has running, for the close and quit tests.
  if (!app.isPackaged) (globalThis as { __lfRunning?: () => string[] }).__lfRunning = () => runHost.running();
  // Save Image of a panel item. The renderer gives the item's box; main captures and writes the PNG.
  // Only to the path the engine asked for (panelAction exportImage), as a .png, atomically.
  ipcMain.handle(IPC.runCaptureImage, async (e, rect: { x: number; y: number; width: number; height: number }, path: string) => {
    try {
      const p = String(path);
      if (!/\.png$/i.test(p)) return { ok: false, error: 'Save Image writes PNG files. Give a path that ends in .png.' };
      // The engine's request can reach main a moment after the window's, so look twice.
      if (!runHost.takeImagePath(p) && !(await new Promise((r) => setTimeout(r, 250)).then(() => runHost.takeImagePath(p)))) {
        return { ok: false, error: 'Save Image can only write the path the running program gave it.' };
      }
      const r = { x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) };
      const img = await e.sender.capturePage(r);
      await writeAtomic(p, img.toPNG());
      return { ok: true, value: undefined };
    } catch (err) {
      return { ok: false, error: `Save Image failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  });
  registerProjectIpc(shell, instrumentService(engine));
  registerProjectToolsIpc(projectTools(shell, engine));
  // Renderer-named type, class and control files are written only in the project, beside an open
  // program, or where the user picked in a dialog.
  const writeGuard = makeWriteGuard({ projectPath: () => shell.project()?.path ?? null, openPaths: () => shell.openIds().map((i) => shell.store.pathOf(i)) });
  shell.onOpenGrant((p) => writeGuard.grant(p));
  registerTypedefIpc(typedefService(shell.store), getWindow, writeGuard);
  // Shell integration 3: composite control files and bridge tokens (Settings).
  const projectPath = () => shell.project()?.path ?? null;
  registerControlIpc(controlService(projectPath), getWindow, projectPath, writeGuard);
  const bridgeTokens = bridgeTokenService(secrets);
  registerBridgeIpc(bridgeTokens);
  // Classes, method programs and packed libraries; File > New from Template.
  const openProgram = (abs: string) => {
    const id = shell.openIds().find((i) => shell.store.pathOf(i) === abs);
    return id ? shell.store.get(id) : undefined;
  };
  registerClassIpc(classService({ registry: shell.registry, project: shell.project, setProject: shell.setProject, openProgram }), getWindow, shell.project, writeGuard);
  registerTemplateIpc(templateService({
    templatesDir: builtInTemplatesDir(app.isPackaged ? process.resourcesPath : app.getAppPath()),
    defaultDir: join(app.getPath('home'), 'Documents', 'LabFlow'),
    openProject: shell.openProject, openPath: shell.openPath,
  }));
  // I20: help and examples. Dev and e2e may point the example copies elsewhere (LABFLOW_USER_EXAMPLES).
  const userExamples = (!app.isPackaged && process.env['LABFLOW_USER_EXAMPLES']) || userExamplesDir(app.getPath('home'));
  registerHelpIpc(helpService({ root: app.isPackaged ? process.resourcesPath : app.getAppPath(), userExamples }, shell.openPath));
  const tools = setupShellTools(shell, getWindow);
  registerAppShellIpc({ shell, getWindow });   // Build Application, Print to PDF
  // A built app never saves, so its window skips the Save prompts; its run guard is asked by installRuntime.
  closeAll = runtime ? null : () => shell.closeAll();
  const win = createMainWindow();
  // Every way out: abort what still runs, let it clean up (bounded), stop the engine, then go.
  const shutdown = async () => {
    tools.stop();
    await engine.shutdown();
    await closeAllBridges().catch(() => undefined);
  };
  if (runtime) installRuntime({ mode: runtime, win, setMenu: (m) => lockMenu(Menu, m), openPath: shell.openPath,
    exit: (code) => void shutdown().finally(() => app.exit(code)), showError: (m) => dialog.showErrorBox('LabFlow', m),
    onEngineEvent: (cb) => engine.on(cb), confirmExit: () => runGuard(shell.openIds(), 'quit') });
  else win.webContents.once('did-finish-load', () => void tools.offerRecovery());
  // Files on the command line (Windows file association) and macOS open-file, once the window loaded.
  if (!runtime) {
    docOpener = {
      openProgram: (p) => shell.openPath(p),
      openProject: (p) => shell.openProject(p),
      onError: (p, error) => void dialog.showMessageBox({ type: 'warning', message: t('dialog.couldNotOpenFile'), detail: `${p}\n${error}` }),
    };
    docs.add(docPathsFromArgv(process.argv));
    win.webContents.once('did-finish-load', () => docs.ready());
  }
  // First run (packaged only): copy the examples to ~/Documents/LabFlow/Examples and open add-two-numbers.
  if (app.isPackaged && !runtime) win.webContents.once('did-finish-load', () => void firstRun({ examplesSrc: bundledExamplesDir({ packaged: true, resourcesPath: process.resourcesPath, appPath: app.getAppPath() }) })
    .then((r) => (r.open ? shell.openPath(r.open) : undefined)).catch((e: unknown) => console.error('First run:', e)));
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
  // Quit waits for an answer for every dirty doc and every running program; Cancel on any of them keeps LabFlow open.
  // A second Cmd+Q while the prompts are open joins the same close (minor 13); a failure is shown, not swallowed.
  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    void shell.closeAll('quit').then(async (ok) => {
      if (!ok || quitting) return;
      quitting = true;
      await shutdown();
      app.quit();
    }, (err: unknown) => void dialog.showMessageBox({ type: 'warning', message: t('dialog.couldNotClose'), detail: err instanceof Error ? err.message : String(err) }));
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

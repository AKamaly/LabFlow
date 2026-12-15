// Runtime mode. LabFlow started with `--lf-runtime <dir>`, or a built app that carries
// Contents/Resources/lf-app/app.json, shows only its main program's panel: no editor, no docks, and a menu with
// Quit alone. It runs the program at launch and quits when the run stops.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron';
import { LF_APP_DIR, MANIFEST, type RuntimeManifest } from './builder';
import { t } from '../shared/i18n';
import { isAbsPath } from '../shared/model/paths';

export const RUNTIME_FLAG = '--lf-runtime';
/** The renderer shows the runtime surface when its URL hash is this. */
export const RUNTIME_HASH = 'runtime';
/** The English text; editorAllowed returns it in the UI language. */
export const EDITOR_REFUSED = 'This is a built LabFlow app. It runs one program and has no editor.';

export interface RuntimeMode {
  dir: string;
  manifest: RuntimeManifest;
  /** Absolute path of the main program. */
  main: string;
}

/** The folder after --lf-runtime (`--lf-runtime <dir>` or `--lf-runtime=<dir>`), or null. */
export function runtimeDirFromArgv(argv: string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === RUNTIME_FLAG) return argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null;
    if (a.startsWith(`${RUNTIME_FLAG}=`)) return a.slice(RUNTIME_FLAG.length + 1) || null;
  }
  return null;
}

export function readManifest(dir: string, read: (p: string) => string = (p) => readFileSync(p, 'utf8')): RuntimeManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(read(join(dir, MANIFEST)));
  } catch {
    throw new Error(`${join(dir, MANIFEST)} is missing or is not valid JSON.`);
  }
  const m = raw as Partial<RuntimeManifest>;
  if (m.format !== 'labflow.app' || typeof m.main !== 'string' || !m.main || typeof m.name !== 'string') {
    throw new Error(`${join(dir, MANIFEST)} is not a LabFlow app manifest.`);
  }
  // Relative and inside lf-app on every platform: no root, no drive ('C:'), no '..' by either separator.
  if (isAbsPath(m.main) || /^[A-Za-z]:/.test(m.main) || m.main.startsWith('\\') || m.main.split(/[\\/]/).includes('..')) throw new Error(`The app's main program "${m.main}" must be inside ${dir}.`);
  return { title: m.name, appVersion: '0.0.0', bundleId: '', packs: [], files: [], version: 1, ...m } as RuntimeManifest;
}

/**
 * Runtime mode for this launch, or null for the normal editor. The flag wins; otherwise a built app finds lf-app
 * beside itself.
 */
export function detectRuntime(o: { argv: string[]; resourcesPath: string; packaged: boolean; exists?: (p: string) => boolean;
  read?: (p: string) => string }): RuntimeMode | null {
  const exists = o.exists ?? existsSync;
  const flag = runtimeDirFromArgv(o.argv);
  const bundled = join(o.resourcesPath, LF_APP_DIR);
  const dir = flag ?? (o.packaged && exists(join(bundled, MANIFEST)) ? bundled : null);
  if (!dir) return null;
  const manifest = readManifest(dir, o.read);
  return { dir, manifest, main: join(dir, manifest.main) };
}

/** The whole menu of a built app: the app menu with Quit. Quit exits at once: a built app has nothing to save. */
export function runtimeMenuTemplate(title: string, quit?: () => void): MenuItemConstructorOptions[] {
  const item: MenuItemConstructorOptions = quit
    ? { label: t('runtime.quitApp', { title }), accelerator: 'CmdOrCtrl+Q', click: () => quit() }
    : { role: 'quit', label: t('runtime.quitApp', { title }) };
  return [{ label: title, submenu: [item] }];
}

/** Every editor action (open, new, edit) is refused in runtime mode with this text. */
export function editorAllowed(mode: RuntimeMode | null): { ok: true } | { ok: false; error: string } {
  return mode ? { ok: false, error: t('runtime.editorRefused') } : { ok: true };
}

interface MenuApi<M> {
  buildFromTemplate(t: MenuItemConstructorOptions[]): M;
  setApplicationMenu(m: M | null): void;
}

/**
 * Sets the runtime menu and keeps it: the shell rebuilds the app menu on its own (recent files, project changes), and
 * in a built app every rebuild would bring the editor's menus back. Later setApplicationMenu calls set the runtime
 * menu again.
 */
export function lockMenu<M>(menu: MenuApi<M>, template: MenuItemConstructorOptions[]): void {
  const locked = menu.buildFromTemplate(template);
  const set = menu.setApplicationMenu.bind(menu);
  set(locked);
  menu.setApplicationMenu = () => set(locked);
}

export function isRuntimeHash(hash: string): boolean {
  return hash.replace(/^#/, '') === RUNTIME_HASH;
}

/**
 * Main-side runtime start: the Quit-only menu, the window titled for the app, the main program opened (the runtime
 * renderer runs it), and quit as soon as the window closes, with no Save prompt (a built app never saves).
 */
export function installRuntime(o: {
  mode: RuntimeMode;
  win: BrowserWindow;
  setMenu(template: MenuItemConstructorOptions[]): void;
  openPath(path: string): Promise<{ ok: boolean; error?: string }>;
  exit(code: number): void;
  showError(message: string): void;
  /** Engine events main sees (EngineHost.on). A finished run of the main program quits, unless it failed. */
  onEngineEvent(cb: (e: { t: string; result?: unknown }) => void): void;
  /** How long the final values stay on screen before quitting. */
  lingerMs?: number;
  /**
   * Asked before Quit or a closing window while the program runs (the shell's run guard: "Stop the run
   * and close?", then abort and wait). False keeps the app open. Without it the app exits at once.
   */
  confirmExit?: () => Promise<boolean>;
}): void {
  const title = o.mode.manifest.title || o.mode.manifest.name;
  let leaving = false;
  const leave = async () => {
    if (o.confirmExit && !(await o.confirmExit())) return;
    leaving = true;
    o.exit(0);
  };
  o.setMenu(runtimeMenuTemplate(title, () => void leave()));
  o.win.setTitle(title);
  o.win.on('page-title-updated', (e) => e.preventDefault());
  o.win.on('close', (e) => {
    if (leaving) return;
    e.preventDefault();
    void leave();
  });
  // A renderer cannot close its own window (window.close() is ignored for a window it did not open), so main
  // quits when the run stops. A failed run stays on screen with its error until the user quits.
  o.onEngineEvent((e) => {
    const status = e.t === 'finished' ? (e.result as { status?: string } | undefined)?.status : undefined;
    if (status && status !== 'error') setTimeout(() => o.exit(0), o.lingerMs ?? 300);
  });
  o.win.webContents.once('did-finish-load', () => {
    void o.openPath(o.mode.main).then((r) => {
      if (!r.ok) {
        o.showError(t('runtime.couldNotOpenProgram', { title, error: r.error ?? t('runtime.unknownError') }));
        o.exit(1);
      }
    });
  });
}

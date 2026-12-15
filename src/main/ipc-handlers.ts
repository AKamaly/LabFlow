// Main-side handlers for documents, projects, menus and the node catalog.
// The DocStore here is the authoritative copy of every open program; the renderer only mirrors it.
import fs from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron';
import { registerAll } from '../engine/nodes';
import { NodeRegistry } from '../engine/registry';
import { describe, portsFor, type NodeMeta, type PortsResult } from '../shared/catalog';
import {
  IPC,
  type CompileSummary,
  type DocEvent,
  type LfResult,
  type MenuCommand,
  type OpenDocInfo,
  type ShortcutRow,
} from '../shared/ipc';
import { newProgram, parseProgram, parseProject, serializeProgram, serializeProject } from '../shared/model/schema';
import type { EditOp, ProgramDoc, ProjectDoc } from '../shared/model/types';
import { DocStore } from '../shared/store/doc-store';
import { readText, writeAtomic } from './files';
import { buildMenuTemplate, isThemeChoice, shortcutRows, type ThemeChoice } from './menu';
import { packMeta, packPorts } from './pack-catalog';
import { UNMAPPED_KIND, unmappedPorts } from '../engine/nodes/interop';
import { compileSummary, docKey, makeDocResolver, type DocResolver } from './run-docs';
import { runContext } from './run-context';
import { RecentFiles, SettingsStore } from './settings';
import { t } from '../shared/i18n';
import { copyDiagnosticsAndTell, reportBug } from './diagnostics-wiring';

const PROGRAM_FILTERS = () => [{ name: t('dialog.filterProgram'), extensions: ['lfp'] }];
const PROJECT_FILTERS = () => [{ name: t('dialog.filterProject'), extensions: ['lfproj'] }];
// Shell integration 3: File > Open also takes class files; they open in the Class Editor, not as a program tab.
// And project files, which open as the project.
const OPEN_FILTERS = () => [{ name: t('dialog.filterProgramOrClass'), extensions: ['lfp', 'lfproj', 'lfclass'] }];

/** The name a program takes from its file (Save As, and files an older LabFlow saved as "Untitled"). */
export function nameFromPath(path: string): string {
  return basename(path).replace(/\.lfp$/i, '');
}
/** Older LabFlow builds saved every new program as "Untitled"; such a file shows its file name instead. */
export function staleUntitledName(name: string, path: string): string | null {
  const fromFile = nameFromPath(path);
  return /^Untitled( \d+)?$/.test(name) && fromFile !== name ? fromFile : null;
}

const ok = <T>(value: T): LfResult<T> => ({ ok: true, value });
const fail = (e: unknown): LfResult<never> => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

export interface ShellContext {
  store: DocStore;
  registry: NodeRegistry;
  /** Every open doc id. */
  openIds(): string[];
  /** The compile and run key of an open doc: its path, or `untitled:<docId>`. */
  keyOf(docId: string): string;
  /** Resolves program keys to open docs first, then to files on disk. */
  resolver(): DocResolver;
  /** The open project, if any. */
  project(): { doc: ProjectDoc; path: string } | null;
  /** Sends an event to the window. */
  send(channel: string, payload: unknown): void;
  /** Opens a program file (the same path File > Open takes). */
  openPath(path: string): Promise<LfResult<string>>;
  /** Saves a doc, asking for a path when it has none. Resolves null when the user cancels. */
  save(docId: string): Promise<string | null>;
  /** Closes a doc, asking Save / Don't Save / Cancel when dirty. Resolves false when the user cancels. */
  closeDoc(docId: string): Promise<boolean>;
  /**
   * Closes every open doc, one prompt per dirty doc. Resolves false (and stops asking) on the first Cancel. A second
   * call while the first is still asking gets the same promise.
   */
  closeAll(verb?: 'close' | 'quit'): Promise<boolean>;
  /** Asked before a running doc closes (run-guard.ts). False keeps it open. */
  setCloseGuard(guard: (docIds: string[], verb?: 'close' | 'quit') => Promise<boolean>): void;
  /**
   * Told of each file the write guard may later write: a File > Open pick, and an existing class
   * file opened by path (Open Recent, a drop). Only an existing .lfclass, so a granted path is never a stranger's file.
   */
  onOpenGrant(cb: (path: string) => void): void;
  /** Opens a recovered doc as a new, dirty doc at its old path. */
  openRecovered(doc: ProgramDoc, path: string | null): string;
  /** Every DocEvent main sends, for main-side listeners (recovery). */
  onDocEvent(cb: (e: DocEvent) => void): () => void;
  /** Shell integration 2: replaces the open project, writes the file and tells the window. */
  setProject(doc: ProjectDoc): Promise<ProjectDoc>;
  /** Shell integration 2: an open program's file moved (Project > Rename); its tab follows. */
  remapPath(oldPath: string, newPath: string): void;
  /** Shell integration 2: opens a project file (File > Open Project). */
  openProject(path: string): Promise<LfResult<ProjectDoc>>;
  /** Builds the application menu again (after a language change). */
  rebuildMenu?(): Promise<void>;
  /** File > Close Project. Closes the project's open programs (asking about unsaved ones) first. */
  closeProject?(): Promise<boolean>;
}

/** Wires IPC, the menu and the DocStore event stream. `getWindow` returns the window that receives events. */
export function setupShell(getWindow: () => BrowserWindow | null): ShellContext {
  const store = new DocStore();
  const registry = new NodeRegistry();
  registerAll(registry);
  // Dev and e2e only: LABFLOW_SETTINGS_FILE keeps test runs out of the user's recent files.
  const settingsFile = !app.isPackaged ? process.env['LABFLOW_SETTINGS_FILE'] : undefined;
  const settings = settingsFile ? new SettingsStore(settingsFile) : new SettingsStore();
  const recent = new RecentFiles(settings);
  // View > Theme, kept in settings.json. nativeTheme drives prefers-color-scheme in every window.
  let theme: ThemeChoice = 'system';
  let lastTemplate: Parameters<typeof shortcutRows>[0] = [];
  let project: { doc: ProjectDoc; path: string } | null = null;
  let untitled = 0;

  const send = (channel: string, payload: unknown) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  const docListeners = new Set<(e: DocEvent) => void>();
  const emit = (e: DocEvent) => {
    send(IPC.docEvent, e);
    for (const l of docListeners) l(e);
  };
  const emitDirty = (docId: string) => emit({ t: 'dirty', docId, dirty: store.isDirty(docId) });

  store.on((e) => {
    emit(e);
    if (e.t === 'patches') emitDirty(e.docId);
  });

  const ids = new Set<string>();
  const info = (docId: string): OpenDocInfo => ({ docId, doc: store.get(docId), path: store.pathOf(docId), dirty: store.isDirty(docId) });

  const openDoc = (doc: OpenDocInfo['doc'], path: string | null, replaces?: string): string => {
    const docId = store.open(doc, path);
    ids.add(docId);
    emit({ t: 'opened', ...info(docId), ...(replaces ? { replaces } : {}) });
    return docId;
  };

  const rebuildMenu = async () => {
    const list = await recent.list().catch(() => [] as string[]);
    lastTemplate = buildMenuTemplate({
      platform: process.platform,
      recent: list,
      onCommand: (cmd) => onMenuCommand(cmd),
      onOpenRecent: (p) => void openAny(p).then((r) => {
        if (!r.ok) void dialog.showMessageBox({ type: 'warning', message: t('dialog.couldNotOpenFile'), detail: r.error });
      }),
      onClearRecent: () => void recent.clear().then(rebuildMenu),
      theme,
      onTheme: (c) => void setTheme(c),
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(lastTemplate));
  };
  const setTheme = async (c: ThemeChoice) => {
    theme = c;
    nativeTheme.themeSource = c;
    await settings.update((d) => ({ ...d, theme: c })).catch(() => undefined);
    await rebuildMenu();
  };

  const addRecent = async (p: string) => {
    await recent.add(p).catch(() => undefined);
    await rebuildMenu();
  };

  // Main handles the commands that need the system; everything else goes to the renderer.
  const onMenuCommand = (cmd: MenuCommand) => {
    if (cmd === 'help.logFolder') {
      void shell.openPath(app.getPath('logs'));
      return;
    }
    if (cmd === 'help.copyDiagnostics') {
      void copyDiagnosticsAndTell(getWindow());
      return;
    }
    if (cmd === 'help.reportBug') {
      void reportBug(getWindow());
      return;
    }
    if (cmd === 'tools.examples') {
      const dir = join(app.getAppPath(), 'examples');
      if (fs.existsSync(dir)) void shell.openPath(dir);
      else void dialog.showMessageBox({ type: 'info', message: t('dialog.examplesNotInstalled') });
      return;
    }
    if (cmd === 'tools.nodeReference') {
      const ref = join(app.getAppPath(), 'docs', 'node-reference.md');
      if (fs.existsSync(ref)) void shell.openPath(ref);
      else void dialog.showMessageBox({ type: 'info', message: t('dialog.nodeReferenceMissing') });
      return;
    }
    send(IPC.menuCommand, cmd);
  };

  const openPath = async (path: string): Promise<LfResult<string>> => {
    for (const id of ids) if (store.pathOf(id) === path) return ok(id);
    let text: string;
    try {
      text = await readText(path);
    } catch (e) {
      return fail(`LabFlow could not read ${basename(path)}: ${(e as Error).message}`);
    }
    const parsed = parseProgram(text);
    if (!parsed.ok) return fail(parsed.error);
    const stale = staleUntitledName(parsed.doc.name, path);
    const docId = openDoc(stale ? { ...parsed.doc, name: stale } : parsed.doc, path);
    await addRecent(path);
    return ok(docId);
  };

  /** One way in for File > Open, Open Recent and the start screen: programs, projects and classes. */
  const openAny = async (p: string): Promise<LfResult<string | null>> => {
    if (p.toLowerCase().endsWith('.lfproj')) {
      const r = await openProjectAt(p);
      return r.ok ? ok(null) : r;
    }
    if (p.toLowerCase().endsWith('.lfclass')) {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) openGrant?.(p);
      send(IPC.shellEvent, { t: 'openClass', path: p });
      return ok(null);
    }
    return openPath(p);
  };

  const saveTo = async (docId: string, path: string): Promise<string> => {
    await writeAtomic(path, serializeProgram(store.get(docId)));
    store.setPath(docId, path);
    store.markSaved(docId);
    emit({ t: 'saved', docId, path });
    emitDirty(docId);
    await addRecent(path);
    return path;
  };

  const saveAs = async (docId: string): Promise<string | null> => {
    const win = getWindow();
    const doc = store.get(docId);
    const opts = { defaultPath: store.pathOf(docId) ?? `${doc.name}.lfp`, filters: PROGRAM_FILTERS() };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    const path = r.filePath.endsWith('.lfp') ? r.filePath : `${r.filePath}.lfp`;
    // The program takes the new file's name (tab, sidebar, window title, the file's own "name").
    store.rename(docId, nameFromPath(path));
    return saveTo(docId, path);
  };

  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R) =>
    ipcMain.handle(channel, (_e, ...args) => fn(...(args as A)));

  handle(IPC.docOpen, async (path?: string): Promise<LfResult<string | null>> => {
    try {
      const openOne = openAny;
      if (path) return await openOne(path);
      const win = getWindow();
      const opts = { properties: ['openFile' as const], filters: OPEN_FILTERS() };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (r.canceled || !r.filePaths[0]) return ok(null);
      openGrant?.(r.filePaths[0]);
      return await openOne(r.filePaths[0]);
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.docCreate, (): LfResult<string> => {
    untitled += 1;
    return ok(openDoc(newProgram(untitled === 1 ? 'Untitled' : `Untitled ${untitled}`), null));
  });

  handle(IPC.docSave, async (docId: string): Promise<LfResult<string | null>> => {
    try {
      const path = store.pathOf(docId);
      return ok(path ? await saveTo(docId, path) : await saveAs(docId));
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.docSaveAs, async (docId: string): Promise<LfResult<string | null>> => {
    try {
      return ok(await saveAs(docId));
    } catch (e) {
      return fail(e);
    }
  });

  let closeGuard: ((docIds: string[], verb?: 'close' | 'quit') => Promise<boolean>) | null = null;
  let openGrant: ((path: string) => void) | null = null;
  let closingAll: Promise<boolean> | null = null;
  const closeDoc = async (docId: string): Promise<boolean> => {
    // A running program is stopped (with its cleanup) before its tab can close.
    if (closeGuard && !(await closeGuard([docId]))) return false;
    if (store.isDirty(docId)) {
      const name = store.get(docId).name;
      const win = getWindow();
      const opts = {
        type: 'warning' as const,
        message: t('dialog.saveChangesBeforeClosing', { name }),
        detail: t('dialog.changesLostIfNotSaved'),
        buttons: [t('dialog.save'), t('dialog.dontSave'), t('common.cancel')],
        defaultId: 0,
        cancelId: 2,
      };
      // Dev and e2e only: LABFLOW_TEST_DONT_SAVE answers Don't Save, so a test can quit with dirty docs.
      const r = !app.isPackaged && process.env['LABFLOW_TEST_DONT_SAVE'] ? { response: 1 }
        : win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
      if (r.response === 2) return false;
      if (r.response === 0) {
        const path = store.pathOf(docId);
        const saved = path ? await saveTo(docId, path) : await saveAs(docId);
        if (!saved) return false;
      }
    }
    store.close(docId);
    ids.delete(docId);
    emit({ t: 'closed', docId });
    return true;
  };

  handle(IPC.docClose, async (docId: string): Promise<LfResult<boolean>> => {
    try {
      return ok(await closeDoc(docId));
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.docRevert, async (docId: string): Promise<LfResult<string>> => {
    try {
      const path = store.pathOf(docId);
      if (!path) return fail('This program has never been saved, so there is nothing to revert to.');
      const parsed = parseProgram(await readText(path));
      if (!parsed.ok) return fail(parsed.error);
      store.close(docId);
      ids.delete(docId);
      return ok(openDoc(parsed.doc, path, docId));
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.docApply, (docId: string, ops: EditOp[], label: string): LfResult<void> => {
    try {
      store.apply(docId, ops, { label, source: 'user' });
      return ok(undefined);
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.docUndo, (docId: string): LfResult<boolean> => {
    try {
      const r = store.undo(docId);
      emitDirty(docId);
      return ok(r);
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.docRedo, (docId: string): LfResult<boolean> => {
    try {
      const r = store.redo(docId);
      emitDirty(docId);
      return ok(r);
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.docList, (): OpenDocInfo[] => [...ids].map(info));

  const keyOf = (docId: string) => docKey(docId, store.pathOf(docId));
  const resolver = () => makeDocResolver(new Map([...ids].map((id) => [keyOf(id), store.get(id)])));

  handle(IPC.docCompile, (docId: string): CompileSummary => {
    store.get(docId); // throws for an unknown doc
    const ctx = runContext(resolver(), registry, project);
    return compileSummary(keyOf(docId), ctx.getDoc, registry, ctx.options);
  });

  // ---- projects ----
  const emitProject = () => emit({ t: 'project', project: project?.doc ?? null, path: project?.path ?? null });
  const saveProject = async () => {
    if (!project) throw new Error('No project is open.');
    await writeAtomic(project.path, serializeProject(project.doc));
    emitProject();
    return project.doc;
  };

  /** Opens a project file as the project, and lists it in Open Recent. */
  const openProjectAt = async (p: string): Promise<LfResult<ProjectDoc>> => {
    try {
      const parsed = parseProject(await readText(p));
      if (!parsed.ok) return fail(parsed.error);
      project = { doc: parsed.doc, path: p };
      emitProject();
      await addRecent(p);
      return ok(parsed.doc);
    } catch (e) {
      return fail(e);
    }
  };

  handle(IPC.projectOpen, async (path?: string): Promise<LfResult<ProjectDoc | null>> => {
    try {
      let p = path;
      if (!p) {
        const win = getWindow();
        const opts = { properties: ['openFile' as const], filters: PROJECT_FILTERS() };
        const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
        if (r.canceled || !r.filePaths[0]) return ok(null);
        p = r.filePaths[0];
      }
      return await openProjectAt(p);
    } catch (e) {
      return fail(e);
    }
  });

  // File > Close Project. The project's own open programs close first; Cancel on one keeps it all open.
  const closeProject = async (): Promise<boolean> => {
    if (!project) return true;
    const dir = dirname(project.path);
    const listed = new Set(project.doc.programs.map((r) => resolve(dir, r)));
    for (const id of [...ids]) {
      const p = store.pathOf(id);
      if (p && listed.has(p) && ids.has(id) && !(await closeDoc(id))) return false;
    }
    project = null;
    emitProject();
    return true;
  };
  handle(IPC.projectClose, async (): Promise<LfResult<boolean>> => {
    try {
      return ok(await closeProject());
    } catch (e) {
      return fail(e);
    }
  });
  handle(IPC.recentList, async (): Promise<string[]> => recent.list().catch(() => []));
  handle(IPC.menuShortcuts, (): ShortcutRow[] => shortcutRows(lastTemplate));

  handle(IPC.projectCreate, async (): Promise<LfResult<ProjectDoc | null>> => {
    try {
      const r = await dialog.showSaveDialog({ defaultPath: 'Untitled Project.lfproj', filters: PROJECT_FILTERS() });
      if (r.canceled || !r.filePath) return ok(null);
      const path = r.filePath.endsWith('.lfproj') ? r.filePath : `${r.filePath}.lfproj`;
      const name = basename(path).replace(/\.lfproj$/, '');
      project = { doc: { format: 'labflow.project', version: 1, name, programs: [], instruments: [] }, path };
      const saved = await saveProject();
      await addRecent(path);
      return ok(saved);
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.projectAddProgram, async (programPath: string): Promise<LfResult<ProjectDoc>> => {
    try {
      if (!project) return fail('Open or create a project first.');
      const rel = relative(dirname(project.path), programPath);
      if (!project.doc.programs.includes(rel)) project.doc = { ...project.doc, programs: [...project.doc.programs, rel] };
      return ok(await saveProject());
    } catch (e) {
      return fail(e);
    }
  });

  handle(IPC.projectSetInstruments, async (instruments: ProjectDoc['instruments']): Promise<LfResult<ProjectDoc>> => {
    try {
      if (!project) return fail('Open or create a project first.');
      const seen = new Set<string>();
      for (const i of instruments) {
        if (!i.alias) return fail('Every instrument needs an alias.');
        if (seen.has(i.alias)) return fail(`The alias "${i.alias}" is used twice.`);
        seen.add(i.alias);
      }
      project.doc = { ...project.doc, instruments: instruments.map((i) => ({ alias: i.alias, resource: i.resource })) };
      return ok(await saveProject());
    } catch (e) {
      return fail(e);
    }
  });

  // ---- catalog ----
  const testMetas = loadTestCatalog();
  handle(IPC.catalogGet, (): NodeMeta[] => {
    // I17: pack kinds carry the engine's meta (their real config schema), not main's stand-in.
    const metas = describe(registry).map((m) => packMeta(m.kind) ?? m);
    const known = new Set(metas.map((m) => m.kind));
    return [...metas, ...testMetas.filter((m) => !known.has(m.kind))];
  });
  handle(IPC.catalogPorts, async (kind: string, config: Record<string, unknown>): Promise<PortsResult> => {
    const fromPack = await packPorts(kind, config ?? {});
    if (fromPack) return fromPack;
    // an import placeholder keeps the ports it was saved with (its settings check refuses them).
    if (kind === UNMAPPED_KIND) return unmappedPorts(config);
    const def = registry.get(kind);
    if (def) return portsFor(def, config);
    const meta = testMetas.find((m) => m.kind === kind);
    if (meta) return meta.defaultPorts;
    return { error: `Unknown node kind "${kind}".` };
  });

  // The saved theme applies before the window shows, then the menu is built with it checked.
  void settings.load().then((d) => {
    if (isThemeChoice(d['theme'])) {
      theme = d['theme'];
      nativeTheme.themeSource = theme;
    }
  }).catch(() => undefined).finally(() => void rebuildMenu());
  return {
    rebuildMenu,
    closeProject,
    store, registry, keyOf, resolver, send, openPath,
    openIds: () => [...ids],
    project: () => project,
    save: async (docId) => {
      const path = store.pathOf(docId);
      return path ? saveTo(docId, path) : saveAs(docId);
    },
    closeDoc,
    closeAll: (verb) => (closingAll ??= (async () => {
      if (closeGuard && !(await closeGuard([...ids], verb))) return false;
      for (const id of [...ids]) if (ids.has(id) && !(await closeDoc(id))) return false;
      return true;
    })().finally(() => { closingAll = null; })),
    setCloseGuard: (g) => { closeGuard = g; },
    onOpenGrant: (cb) => { openGrant = cb; },
    openRecovered: (doc, path) => {
      const docId = store.open(doc, path);
      store.markDirty(docId);
      ids.add(docId);
      emit({ t: 'opened', ...info(docId) });
      return docId;
    },
    onDocEvent: (cb) => {
      docListeners.add(cb);
      return () => docListeners.delete(cb);
    },
    setProject: async (doc) => {
      if (!project) throw new Error('No project is open.');
      project = { ...project, doc };
      return saveProject();
    },
    remapPath: (oldPath, newPath) => {
      for (const id of ids) {
        if (store.pathOf(id) !== oldPath) continue;
        store.setPath(id, newPath);
        emit({ t: 'saved', docId: id, path: newPath });
        emitDirty(id);
      }
    },
    openProject: (p) => openProjectAt(p),
  };
}

/**
 * Dev and e2e only: LABFLOW_TEST_CATALOG names a JSON file of NodeMeta entries that stand in for nodes this
 * branch does not register yet. Ignored in a packaged app.
 */
function loadTestCatalog(): NodeMeta[] {
  const file = process.env['LABFLOW_TEST_CATALOG'];
  if (app.isPackaged || !file) return [];
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as NodeMeta[];
  } catch {
    return [];
  }
}

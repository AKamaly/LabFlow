// Shell integration 3: class files (.lfclass) in the Class Editor, their method programs, the
// project tree's Classes and Libraries sections, and Build Packed Library writing a .lfpack-lib.
import fs from 'node:fs';
import { t } from '../shared/i18n';
import { basename, dirname, join, relative } from 'node:path';
import { dialog, ipcMain, type BrowserWindow } from 'electron';
import type { NodeRegistry } from '../engine/registry';
import { buildPackedLib, readPackedLibManifest } from '../engine/packlib/library';
import { CLASS_EXT, checkClass, methodFileStem, methodPath, newClass, newMethodProgram, parentPath, parseClass, serializeClass,
  type ClassDoc } from '../shared/model/classdoc';
import { PACKLIB_EXT } from '../shared/model/packlib';
import { parseProgram, serializeProgram } from '../shared/model/schema';
import type { PanelItem, ProgramDoc, ProjectDoc } from '../shared/model/types';
import { IPC, type ClassFile, type ClassTreeEntry as ClassTreeInfo, type LfResult, type LibraryTreeEntry as LibraryTreeInfo,
  type PackLibBuildRequest } from '../shared/ipc';
import { readText, writeAtomic } from './files';
import type { WriteGuard } from './write-guard';

const NAME = /^[A-Za-z_][A-Za-z0-9_ ]*$/;
const MAX_CHAIN = 16;

export interface ClassServiceDeps {
  registry: NodeRegistry;
  project(): { doc: ProjectDoc; path: string } | null;
  setProject(doc: ProjectDoc): Promise<ProjectDoc>;
  /** An open program by absolute path (its unsaved edits), else undefined so the file on disk is read. */
  openProgram?(abs: string): ProgramDoc | undefined;
}

const posix = (p: string) => p.split('\\').join('/');

export function classService(d: ClassServiceDeps) {
  const readClass = async (path: string): Promise<ClassDoc> => {
    const r = parseClass(await readText(path).catch((e: Error) => {
      throw new Error(`LabFlow could not read ${basename(path)}: ${e.message}`);
    }));
    if (!r.ok) throw new Error(`${basename(path)}: ${r.error}`);
    return r.doc;
  };
  /** The parent chain with paths, nearest first. */
  const chain = async (path: string, doc: ClassDoc): Promise<{ path: string; doc: ClassDoc }[]> => {
    const out: { path: string; doc: ClassDoc }[] = [];
    const seen = new Set([path]);
    let p = parentPath(path, doc);
    while (p) {
      if (seen.has(p) || out.length >= MAX_CHAIN) throw new Error(`${doc.name} inherits from itself through ${basename(p)}.`);
      seen.add(p);
      const parent = await readClass(p);
      out.push({ path: p, doc: parent });
      p = parentPath(p, parent);
    }
    return out;
  };
  const readProgram = async (abs: string): Promise<ProgramDoc> => {
    const open = d.openProgram?.(abs);
    if (open) return open;
    const r = parseProgram(await readText(abs));
    if (!r.ok) throw new Error(`${basename(abs)}: ${r.error}`);
    return r.doc;
  };
  const addToProject = async (abs: string): Promise<void> => {
    const p = d.project();
    if (!p) return;
    const rel = posix(relative(dirname(p.path), abs));
    if (rel.startsWith('..') || p.doc.programs.includes(rel)) return;
    await d.setProject({ ...p.doc, programs: [...p.doc.programs, rel] });
  };

  const svc = {
    async read(path: string): Promise<ClassFile> {
      const doc = await readClass(path);
      return { path, doc, ancestors: (await chain(path, doc)).map((a) => a.doc) };
    },
    /** Writes a new empty class and adds it to the open project when it is inside the project folder. */
    async create(path: string): Promise<ClassFile> {
      const file = path.endsWith(CLASS_EXT) ? path : `${path}${CLASS_EXT}`;
      const name = basename(file, CLASS_EXT).replace(/[^A-Za-z0-9_ ]/g, '').trim() || 'Thing';
      await writeAtomic(file, serializeClass(newClass(/^[A-Za-z_]/.test(name) ? name : `C ${name}`)));
      await addToProject(file);
      return svc.read(file);
    },
    async save(path: string, doc: ClassDoc): Promise<void> {
      const r = checkClass(doc);
      if (!r.ok) throw new Error(r.error);
      await writeAtomic(path, serializeClass(r.doc));
    },
    /** New Method and Override…: writes the method program beside the class, adds the method and saves the class. */
    async newMethod(path: string, doc: ClassDoc, name: string, override: boolean): Promise<{ doc: ClassDoc; methodPath: string }> {
      const n = name.trim();
      if (!NAME.test(n)) throw new Error('A method name starts with a letter and uses letters, digits, spaces or _.');
      if (doc.methods.some((m) => m.name === n)) throw new Error(`${doc.name} already has a method named ${n}.`);
      let extra = { inputs: [] as PanelItem[], outputs: [] as PanelItem[] };
      let scope: 'public' | 'private' = 'public';
      if (override) {
        const found = (await chain(path, doc)).map((a) => ({ a, m: a.doc.methods.find((m) => m.name === n && m.dynamic) })).find((x) => x.m);
        if (!found?.m) throw new Error(`No parent of ${doc.name} has a dynamic method named ${n} to override.`);
        const parentProg = await readProgram(methodPath(found.a.path, found.m));
        const item = (id: string) => parentProg.panel.items.find((i) => i.id === id);
        extra = {
          inputs: parentProg.connector.inputs.slice(1).map(item).filter((i): i is PanelItem => !!i),
          outputs: parentProg.connector.outputs.slice(1).map(item).filter((i): i is PanelItem => !!i),
        };
        scope = found.m.scope;
      }
      const rel = `${methodFileStem(doc.name)}.${methodFileStem(n)}.lfp`;
      const abs = join(dirname(path), rel);
      if (fs.existsSync(abs)) throw new Error(`${rel} already exists beside the class. Pick another method name.`);
      await writeAtomic(abs, serializeProgram(newMethodProgram(path, doc.name, n, extra)));
      const next: ClassDoc = { ...doc, methods: [...doc.methods, { name: n, path: rel, dynamic: override, scope }] };
      await svc.save(path, next);
      return { doc: next, methodPath: abs };
    },
    /** The project tree's Classes and Libraries. A file that cannot be read shows its problem instead. */
    async tree(): Promise<{ classes: ClassTreeInfo[]; libraries: LibraryTreeInfo[] }> {
      const p = d.project();
      if (!p) return { classes: [], libraries: [] };
      const dir = dirname(p.path);
      const classes: ClassTreeInfo[] = [];
      for (const rel of p.doc.programs.filter((r) => r.endsWith(CLASS_EXT))) {
        try {
          const doc = await readClass(join(dir, rel));
          classes.push({ rel, name: doc.name, ...(doc.parent ? { parent: basename(doc.parent, CLASS_EXT) } : {}),
            methods: doc.methods.map((m) => ({ name: m.name, path: m.path, dynamic: m.dynamic })) });
        } catch (e) {
          classes.push({ rel, name: basename(rel, CLASS_EXT), methods: [], error: (e as Error).message });
        }
      }
      const libraries: LibraryTreeInfo[] = [];
      for (const l of p.doc.libraries ?? []) {
        try {
          const m = readPackedLibManifest(new Uint8Array(await fs.promises.readFile(join(dir, l.path))), l.version ? { wantVersion: l.version } : {});
          libraries.push({ rel: l.path, name: m.name, version: m.libraryVersion, programs: m.exports.map((e) => ({ name: e.name, path: e.path })) });
        } catch (e) {
          libraries.push({ rel: l.path, name: basename(l.path, PACKLIB_EXT), version: l.version ?? '', programs: [],
            error: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'The library file is missing.' : (e as Error).message });
        }
      }
      return { classes, libraries };
    },
    /** Builds a packed library from project programs and writes it to `out`. */
    async buildLibrary(req: PackLibBuildRequest, out: string): Promise<string> {
      const p = d.project();
      if (!p) throw new Error('Open a project first. A packed library is built from a project\'s programs.');
      const root = dirname(p.path);
      const docs = new Map<string, ProgramDoc>();
      const getDoc = (abs: string): ProgramDoc | undefined => {
        if (!docs.has(abs)) {
          const open = d.openProgram?.(abs);
          if (open) docs.set(abs, open);
          else {
            try {
              const r = parseProgram(fs.readFileSync(abs, 'utf8'));
              if (r.ok) docs.set(abs, r.doc);
            } catch { /* missing: the builder names it */ }
          }
        }
        return docs.get(abs);
      };
      const bytes = buildPackedLib({ name: req.name.trim(), libraryVersion: req.libraryVersion.trim(), root,
        programs: req.programs.map((rel) => join(root, rel)), includeSource: req.includeSource }, getDoc, d.registry);
      const file = out.endsWith(PACKLIB_EXT) ? out : `${out}${PACKLIB_EXT}`;
      await fs.promises.mkdir(dirname(file), { recursive: true });
      await fs.promises.writeFile(file, bytes);
      return file;
    },
    async addLibrary(abs: string): Promise<ProjectDoc> {
      const p = d.project();
      if (!p) throw new Error('Open a project first.');
      const rel = posix(relative(dirname(p.path), abs));
      readPackedLibManifest(new Uint8Array(await fs.promises.readFile(abs)));   // refuses a file that is not a library
      const libs = p.doc.libraries ?? [];
      if (libs.some((l) => l.path === rel)) return p.doc;
      return d.setProject({ ...p.doc, libraries: [...libs, { path: rel }] });
    },
    async removeLibrary(rel: string): Promise<ProjectDoc> {
      const p = d.project();
      if (!p) throw new Error('Open a project first.');
      return d.setProject({ ...p.doc, libraries: (p.doc.libraries ?? []).filter((l) => l.path !== rel) });
    },
  };
  return svc;
}

/** `guard`: Save and New Method write only inside the project, beside an open program, or where a dialog said. */
export function registerClassIpc(svc: ReturnType<typeof classService>, getWindow: () => BrowserWindow | null,
  project: () => { path: string } | null, guard: WriteGuard): void {
  const wrap = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (_e: unknown, ...a: A): Promise<LfResult<R>> => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
  const save = async (title: string, name: string, ext: string, label: string): Promise<string | null> => {
    const w = getWindow();
    const p = project();
    const opts = { title, defaultPath: p ? join(dirname(p.path), name) : name, filters: [{ name: label, extensions: [ext.slice(1)] }] };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    guard.grant(r.filePath.endsWith(ext) ? r.filePath : `${r.filePath}${ext}`);
    return r.filePath;
  };
  ipcMain.handle(IPC.classNew, wrap(async () => {
    const f = await save(t('dialog.newClass'), `Thing${CLASS_EXT}`, CLASS_EXT, t('dialog.filterClass'));
    return f ? svc.create(f) : null;
  }));
  ipcMain.handle(IPC.classRead, wrap((p: string) => svc.read(String(p))));
  ipcMain.handle(IPC.classSave, wrap(async (p: string, doc: ClassDoc) => svc.save(guard.check(String(p), CLASS_EXT), doc)));
  ipcMain.handle(IPC.classNewMethod, wrap(async (p: string, doc: ClassDoc, name: string, override: boolean) => svc.newMethod(guard.check(String(p), CLASS_EXT), doc, String(name), !!override)));
  ipcMain.handle(IPC.classTree, wrap(() => svc.tree()));
  ipcMain.handle(IPC.packlibBuild, wrap(async (req: PackLibBuildRequest) => {
    const f = await save(t('dialog.buildPackedLibrary'), `${(req.name || 'Library').trim()}${PACKLIB_EXT}`, PACKLIB_EXT, t('dialog.filterPackedLibrary'));
    return f ? svc.buildLibrary(req, f) : null;
  }));
  ipcMain.handle(IPC.projectAddLibrary, wrap(async () => {
    const w = getWindow();
    const opts = { title: t('dialog.addPackedLibrary'), properties: ['openFile' as const], filters: [{ name: t('dialog.filterPackedLibrary'), extensions: ['lfpack-lib'] }] };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    return svc.addLibrary(r.filePaths[0]);
  }));
  ipcMain.handle(IPC.projectRemoveLibrary, wrap((rel: string) => svc.removeLibrary(String(rel))));
}

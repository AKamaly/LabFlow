// Standalone app builds: copies the running LabFlow .app, puts a project's program (and everything it
// reaches) into Contents/Resources/lf-app/, writes the bundle's Info.plist identity, sets its icon, and ad-hoc signs
// it. The copy starts in runtime mode (runtime-mode.ts) because it finds lf-app/app.json beside itself.
//
// Windows: copies the folder that holds the running LabFlow.exe to <outDir>\<name>\, renames the
// executable to <name>.exe, and puts lf-app in its resources folder. The result is a folder the user can zip and
// copy to another PC. It is not signed, and the build's icon is not applied (that needs a resource editor).
//
// Programs ship as readable .lfp JSON. Paths inside lf-app keep their place relative to the project folder, so
// every relative reference (subprograms, classes, packed libraries) still resolves.
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, rename, rm, stat, writeFile, readdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep, win32 } from 'node:path';
import { promisify } from 'node:util';
import { dirOf, resolvePath } from '../engine/exec';
import { methodPath, parentPath, parseClass } from '../shared/model/classdoc';
import { parseProgram } from '../shared/model/schema';
import type { Diagram, ProgramDoc, ProjectDoc } from '../shared/model/types';
import { appDataDir } from './app-data';

export type AppBuild = NonNullable<ProjectDoc['builds']>[number];

/** The manifest at lf-app/app.json. `main` is relative to lf-app. */
export interface RuntimeManifest {
  format: 'labflow.app';
  version: 1;
  name: string;
  title: string;
  appVersion: string;
  bundleId: string;
  main: string;
  packs: string[];
  files: string[];
}

export const LF_APP_DIR = 'lf-app';
export const MANIFEST = 'app.json';

export interface BuildDeps {
  /**
   * The running LabFlow: the bundle (…/LabFlow.app) on the Mac, the folder that holds LabFlow.exe on Windows
   * (selfAppOf gives either).
   */
  selfApp: string;
  /** The project file (.lfproj). Relative paths in the project and in `build` resolve against its folder. */
  projectPath: string;
  /** Runs a command (plutil, codesign, sips, iconutil, ditto). Tests pass a fake. */
  exec(cmd: string, args: string[]): Promise<void>;
  /** User packs folder; defaults to ~/Library/Application Support/LabFlow/packs. */
  userPacksDir?: string;
  /** Defaults to process.platform. 'win32' builds the Windows folder; anything else the Mac .app. */
  platform?: NodeJS.Platform;
}

const exists = (p: string) => stat(p).then(() => true, () => false);

/** `Data Logger 2` -> `data-logger-2`. */
export function slug(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'app';
}

export function bundleIdFor(name: string): string {
  return `com.testflowinc.labflow.app.${slug(name)}`;
}

/** The .app folder that holds `p` (app.getAppPath() is …/LabFlow.app/Contents/Resources/app.asar). */
export function enclosingApp(p: string): string {
  const i = p.lastIndexOf('.app/');
  if (p.endsWith('.app')) return p;
  if (i < 0) throw new Error('This LabFlow is not running from an .app bundle, so it cannot build apps. Use a packaged LabFlow.');
  return p.slice(0, i + 4);
}

/**
 * The running LabFlow to copy: the .app bundle on the Mac, the folder of the executable on Windows (process.execPath
 * is …\LabFlow\LabFlow.exe there). Throws, as enclosingApp does, for an unpackaged LabFlow.
 */
export function selfAppOf(o: { platform: NodeJS.Platform; execPath: string; appPath: string; packaged: boolean }): string {
  if (o.platform === 'win32') {
    if (!o.packaged) throw new Error('This LabFlow is not an installed copy, so it cannot build apps. Use an installed LabFlow.');
    return win32.dirname(o.execPath);
  }
  return enclosingApp(o.appPath);
}

/** Windows refuses these as file or folder names (any extension), and names that end in a dot or a space. */
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

function walkDiagram(d: Diagram, visit: (kind: string, config: Record<string, unknown>) => void): void {
  for (const n of d.nodes) {
    visit(n.kind, n.config);
    for (const f of n.frames ?? []) walkDiagram(f.diagram, visit);
  }
}

/**
 * Every file the main program reaches: subprograms, class files (parents and method programs), and packed libraries.
 * Absolute paths. Throws with the missing file's path when something cannot be read.
 */
export async function reachableFiles(mainAbs: string, read: (p: string) => Promise<string> = (p) => readFile(p, 'utf8')): Promise<string[]> {
  const seen = new Set<string>();
  const order: string[] = [];
  const visit = async (abs: string): Promise<void> => {
    if (seen.has(abs)) return;
    seen.add(abs);
    // A program inside a packed library: ship the library file itself.
    const lib = abs.match(/^(.*?\.lfpack-lib)([\\/]|$)/i);
    if (lib) {
      if (!seen.has(lib[1])) {
        seen.add(lib[1]);
        order.push(lib[1]);
      }
      return;
    }
    let text: string;
    try {
      text = await read(abs);
    } catch {
      throw new Error(`The build needs ${abs}, which could not be read.`);
    }
    order.push(abs);
    if (abs.toLowerCase().endsWith('.lfclass')) {
      const c = parseClass(text);
      if (!c.ok) throw new Error(`${abs}: ${c.error}`);
      const p = parentPath(abs, c.doc);
      if (p) await visit(p);
      for (const m of c.doc.methods) await visit(methodPath(abs, m));
      return;
    }
    const r = parseProgram(text);
    if (!r.ok) throw new Error(`${abs}: ${r.error}`);
    const doc: ProgramDoc = r.doc;
    const refs: string[] = [];
    walkDiagram(doc.diagram, (kind, config) => {
      if ((kind === 'sub' || kind === 'prog.start' || kind === 'prog.wait') && typeof config['path'] === 'string' && config['path']) refs.push(config['path'] as string);
      if (kind.startsWith('obj.') && typeof config['class'] === 'string' && config['class']) refs.push(config['class'] as string);
    });
    for (const rel of refs) await visit(resolvePath(dirOf(abs), rel));
  };
  await visit(mainAbs);
  return order;
}

function inside(root: string, p: string): string {
  const rel = relative(root, p);
  // isAbsolute: on Windows a file on another drive has no relative path ('D:\x').
  if (!rel || rel.startsWith('..') || rel.startsWith(sep) || rel.includes(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`${p} is outside the project folder ${root}. Move it into the project folder to build it into an app.`);
  }
  return rel.split(sep).join('/');
}

async function findPack(id: string, projectDir: string, userPacksDir: string): Promise<string> {
  for (const dir of [join(projectDir, 'packs', id), join(userPacksDir, id)]) if (await exists(join(dir, 'lfpack.json'))) return dir;
  throw new Error(`The pack "${id}" was not found in the project's packs folder or in your packs folder.`);
}

/** PNG to .icns through the usual pipeline (sips sizes, iconutil). */
async function makeIcns(png: string, out: string, exec: BuildDeps['exec']): Promise<void> {
  const set = `${out}.iconset`;
  await rm(set, { recursive: true, force: true });
  await mkdir(set, { recursive: true });
  const entries: [number, string][] = [
    [16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'], [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'], [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png'],
  ];
  for (const [px, name] of entries) await exec('sips', ['-z', String(px), String(px), png, '--out', join(set, name)]);
  await exec('iconutil', ['-c', 'icns', set, '-o', out]);
  await rm(set, { recursive: true, force: true });
}

/**
 * Builds `build` of `project` into `<outDir>/<build.name>.app` (Windows: the folder `<outDir>\<build.name>`) and
 * returns that path. An existing app of that name is replaced.
 */
export async function buildApp(project: ProjectDoc, build: AppBuild, outDir: string, deps: BuildDeps): Promise<string> {
  if (!build.name.trim()) throw new Error('The build needs a name.');
  // The name becomes <outDir>/<name>.app, which is replaced with rm -rf, and comes from a project file.
  if (/[\\/:]/.test(build.name) || /^\.+$/.test(build.name.trim()) || build.name.includes('\0')) {
    throw new Error(`The build name "${build.name}" cannot contain a slash, a colon, or be only dots.`);
  }
  const win = (deps.platform ?? process.platform) === 'win32';
  if (win && (/[<>"|?*]/.test(build.name) || WIN_RESERVED.test(build.name.trim()) || /[. ]$/.test(build.name))) {
    throw new Error(`The build name "${build.name}" cannot be used on Windows: no < > " | ? *, no name like CON or NUL, and no dot or space at the end.`);
  }
  for (const id of build.packs) if (!/^[A-Za-z0-9][\w.-]*$/.test(id) || id.includes('..')) throw new Error(`"${id}" is not a pack id.`);
  if (!/^\d+(\.\d+){0,2}$/.test(build.version)) throw new Error(`The version "${build.version}" must look like 1.0.0.`);
  const projectDir = dirname(deps.projectPath);
  const mainAbs = resolvePath(projectDir, build.main);
  const files = await reachableFiles(mainAbs);
  // Shared values files are project-wide, so they all go.
  for (const g of project.globals ?? []) files.push(resolvePath(projectDir, g));
  // Instrument drivers kept in the project (drivers/*.lfdriver.json).
  const driversDir = join(projectDir, 'drivers');
  if (await exists(driversDir)) {
    for (const f of await readdir(driversDir)) if (f.endsWith('.lfdriver.json')) files.push(join(driversDir, f));
  }
  const rels = [...new Set(files)].map((f) => inside(projectDir, f));

  const app = join(outDir, win ? build.name : `${build.name}.app`);
  // The copy must not land inside the LabFlow it copies (it would copy itself forever).
  const fromSelf = relative(deps.selfApp, app);
  if (!fromSelf || (!fromSelf.startsWith('..') && !isAbsolute(fromSelf))) {
    throw new Error(`Choose an output folder outside ${deps.selfApp}.`);
  }
  await mkdir(outDir, { recursive: true });
  await rm(app, { recursive: true, force: true });
  if (win) {
    await cp(deps.selfApp, app, { recursive: true, verbatimSymlinks: true });
  } else {
    // ditto keeps symlinks inside the Electron framework, which a plain copy can break.
    await deps.exec('ditto', [deps.selfApp, app]);
  }
  const resources = win ? join(app, 'resources') : join(app, 'Contents', 'Resources');
  const lf = join(resources, LF_APP_DIR);
  await rm(lf, { recursive: true, force: true });
  for (const rel of rels) {
    await mkdir(dirname(join(lf, rel)), { recursive: true });
    await cp(join(projectDir, rel), join(lf, rel), { recursive: true });
  }
  const packs: string[] = [];
  for (const id of build.packs) {
    await cp(await findPack(id, projectDir, deps.userPacksDir ?? join(appDataDir(), 'packs')),
      join(lf, 'packs', id), { recursive: true });
    packs.push(`packs/${id}`);
  }
  // The examples and first-run copy belong to the full LabFlow, not to a built app.
  await rm(join(resources, 'examples'), { recursive: true, force: true });

  const bundleId = bundleIdFor(build.name);
  const manifest: RuntimeManifest = {
    format: 'labflow.app', version: 1, name: build.name, title: build.title || build.name, appVersion: build.version, bundleId,
    main: inside(projectDir, mainAbs), packs, files: rels,
  };
  await writeFile(join(lf, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');

  if (win) {
    // <name>.exe starts the copy; Electron finds resources\ beside whatever the executable is called.
    const exe = (await readdir(app)).find((f) => /^labflow\.exe$/i.test(f));
    if (!exe) throw new Error(`${deps.selfApp} has no LabFlow.exe, so it is not an installed LabFlow.`);
    if (exe.toLowerCase() !== `${build.name}.exe`.toLowerCase()) await rename(join(app, exe), join(app, `${build.name}.exe`));
    return app;
  }

  const plist = join(app, 'Contents', 'Info.plist');
  const set = (key: string, value: string) => deps.exec('plutil', ['-replace', key, '-string', value, plist]);
  await set('CFBundleIdentifier', bundleId);
  // CFBundleName stays LabFlow: Electron finds its helper apps ("LabFlow Helper.app") by that name.
  await set('CFBundleDisplayName', build.title || build.name);
  await set('CFBundleShortVersionString', build.version);
  await set('CFBundleVersion', build.version);
  // A built app opens no LabFlow documents.
  await deps.exec('plutil', ['-remove', 'CFBundleDocumentTypes', plist]).catch(() => undefined);
  if (build.icon) {
    const png = resolvePath(projectDir, build.icon);
    if (!(await exists(png))) throw new Error(`The icon ${png} was not found.`);
    await makeIcns(png, join(resources, 'icon.icns'), deps.exec);
  }
  await deps.exec('codesign', ['--force', '--deep', '--sign', '-', app]);
  return app;
}

const pexec = promisify(execFile);
/** The real command runner. */
export async function runCommand(cmd: string, args: string[]): Promise<void> {
  await pexec(cmd, args);
}

/** True when `p` is a LabFlow-built app (it carries lf-app/app.json): a Mac .app or a Windows build folder. */
export async function isBuiltApp(appPath: string): Promise<boolean> {
  return (await exists(join(appPath, 'Contents', 'Resources', LF_APP_DIR, MANIFEST))) || exists(join(appPath, 'resources', LF_APP_DIR, MANIFEST));
}

export function displayAppName(appPath: string): string {
  return basename(appPath).replace(/\.app$/, '');
}

// File > Import from LabVIEW...: takes a .lvproj, .lvlib, .lvclass, .ctl, .vi, .llb or a VI package
// (.vip, .ogp) and makes a LabFlow project beside the source.
// The caller shows a package's licence (readPackageLicence) before calling importFromLabview.
//
// LabVIEW is a trademark of National Instruments.
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { InteropError } from '../../interop/bytes';
import { readLlb } from '../../interop/vi';
import { readRsrc } from '../../interop/rsrc';
import { writeAtomic } from '../files';
import { readCtl } from './ctl';
import { readLvclass } from './lvclass';
import { readLvlib } from './lvlib';
import { readLvproj } from './lvproj';
import { readPackage, readZip, zipFs } from './package';
import { Collector, planImport, type ImportOptions, type ImportPlan, type SourceFs } from './plan';

export { NO_LICENCE_MESSAGE, readPackageLicence } from './package';
export type { ImportOptions } from './plan';

export const IMPORT_EXTENSIONS = ['.lvproj', '.lvlib', '.lvclass', '.ctl', '.vi', '.llb', '.vip', '.ogp'];

export interface ImportResult {
  projectPath: string;
  reportPath: string;
  outDir: string;
  /** Program files, relative to outDir. */
  programs: string[];
  aliases: number;
  plan: ImportPlan;
}

/** Final review I6: the largest single file the importer reads. */
export const MAX_IMPORT_FILE = 512 * 1024 * 1024;

const diskFs: SourceFs = {
  read: async (p) => {
    const st = await stat(p).catch(() => undefined);
    if (st && st.size > MAX_IMPORT_FILE) throw new Error(`${basename(p)} is larger than LabFlow imports (${MAX_IMPORT_FILE / 1024 / 1024} MB).`);
    try {
      return new Uint8Array(await readFile(p));
    } catch {
      return undefined;
    }
  },
};

/**
 * Items a project names are read only from the folder being imported (and below). An item
 * outside it is not read; the report lists it as missing, as it does a file that is not there.
 */
export function confinedFs(root: string): SourceFs {
  return {
    read: async (p) => {
      const abs = resolve(root, p);
      const rel = relative(root, abs);
      if (rel.startsWith('..') || isAbsolute(rel)) return undefined;
      return diskFs.read(abs);
    },
  };
}

/**
 * The readers (lvproj.ts, lvlib.ts, lvclass.ts, plan.ts) work in '/' paths, as a package's zip entries are. A Windows
 * path ('C:\Rigs\Rig.lvproj') goes to them as 'C:/Rigs/Rig.lvproj', which Windows reads the same; with backslashes
 * their posix dirname was '.', so every item was read from the process's folder and came back missing.
 */
export function readerPath(p: string, separator: string = sep): string {
  return separator === '\\' ? p.replace(/\\/g, '/') : p;
}

/** Collects and plans an import without writing anything. */
export async function planFromLabview(sourcePath: string, opts: ImportOptions = {}): Promise<ImportPlan> {
  if (sep === '\\') sourcePath = readerPath(resolve(sourcePath));
  const ext = extname(sourcePath).toLowerCase();
  const name = basename(sourcePath, extname(sourcePath));
  if (!IMPORT_EXTENSIONS.includes(ext)) throw new Error(`LabFlow cannot import ${basename(sourcePath)}: choose a ${IMPORT_EXTENSIONS.join(', ')} file.`);
  let c: Collector;
  if (ext === '.vip' || ext === '.ogp') {
    const bytes = await diskFs.read(sourcePath);
    if (!bytes) throw new Error(`${basename(sourcePath)} could not be read.`);
    const files = readZip(bytes);
    c = new Collector(zipFs(files), opts);
    await readPackage(c, files, name);
  } else {
    c = new Collector(confinedFs(dirname(resolve(sourcePath))), opts);
    c.root = dirname(resolve(sourcePath));
    if (ext === '.lvproj') await readLvproj(c, sourcePath);
    else if (ext === '.lvlib') await readLvlib(c, sourcePath, '');
    else if (ext === '.lvclass') await readLvclass(c, sourcePath, '');
    else if (ext === '.ctl') await readCtl(c, sourcePath);
    else if (ext === '.vi') await c.addVi(sourcePath, '');
    else {
      const bytes = await diskFs.read(sourcePath);
      if (!bytes) throw new Error(`${basename(sourcePath)} could not be read.`);
      let members: { name: string; bytes: Uint8Array }[];
      try {
        members = readLlb(readRsrc(bytes), opts.profile);
      } catch (e) {
        if (e instanceof InteropError) throw new Error(e.message);
        throw e;
      }
      const files = new Map(members.map((m) => [m.name, m.bytes]));
      c.fs = zipFs(files);
      for (const m of members) {
        if (/\.ctl$/i.test(m.name)) await c.addCtl(m.name, '');
        else await c.addVi(m.name, '');
      }
    }
  }
  await c.followLinks();
  return planImport(c, name, sourcePath);
}

/** Imports and writes the LabFlow project into outDir (default: `<name>-labflow` beside the source). */
export async function importFromLabview(sourcePath: string, opts: ImportOptions & { outDir?: string } = {}): Promise<ImportResult> {
  const plan = await planFromLabview(sourcePath, opts);
  const outDir = opts.outDir ?? join(dirname(sourcePath), `${plan.name}-labflow`);
  for (const [rel, text] of plan.files) {
    const abs = resolve(outDir, rel);
    // Every planned file stays inside the output folder, whatever names the source carried.
    const back = relative(resolve(outDir), abs);
    if (!back || back.startsWith('..') || isAbsolute(back)) throw new Error(`The import refused to write ${rel}: it is outside ${outDir}.`);
    await mkdir(dirname(abs), { recursive: true });
    await writeAtomic(abs, text);
  }
  return {
    projectPath: join(outDir, plan.projectFile),
    reportPath: join(outDir, 'IMPORT-REPORT.md'),
    outDir,
    programs: plan.project.programs,
    aliases: plan.project.instruments.length,
    plan,
  };
}

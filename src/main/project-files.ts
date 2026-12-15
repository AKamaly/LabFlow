// Main-side project functions for the Project tree: new, rename and remove programs, and the
// dependency scan. Pure of Electron; the IPC handlers (project-ipc.ts) call these and then emit the project event.
import { promises as fsp } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { renameProgramRefs } from '../shared/model/refs';
import { newProgram, parseProgram, serializeProgram } from '../shared/model/schema';
import { applyOp } from '../shared/model/apply';
import type { ProgramDoc, ProjectDoc } from '../shared/model/types';
import { writeAtomic } from './files';

const exists = (p: string): Promise<boolean> => fsp.access(p).then(() => true, () => false);

const toPosix = (p: string): string => p.split('\\').join('/');

/** Letters, digits, spaces, dots, dashes and underscores only. Throws a plain message when nothing is left. */
export function programFileName(name: string): string {
  const clean = name.trim().replace(/\.lfp$/i, '').replace(/[^\w .-]/g, '').trim();
  if (!clean) throw new Error('Type a name for the program.');
  return `${clean}.lfp`;
}

/** Creates `<project folder>/<name>.lfp`, adds it to the project, and returns both. Never overwrites. */
export async function newProgramInProject(project: { doc: ProjectDoc; path: string }, name: string): Promise<{ doc: ProjectDoc; programPath: string }> {
  const dir = dirname(project.path);
  const file = programFileName(name);
  const abs = join(dir, file);
  if (await exists(abs)) throw new Error(`A file named ${file} already exists in the project folder.`);
  await writeAtomic(abs, serializeProgram(newProgram(basename(file, '.lfp'))));
  return { doc: { ...project.doc, programs: [...project.doc.programs, toPosix(relative(dir, abs))] }, programPath: abs };
}

export interface RenameResult {
  doc: ProjectDoc;
  newPath: string;
  /** Absolute paths of programs on disk whose `sub` nodes were repointed. */
  updated: string[];
}

/**
 * Renames a program file, updates the project list, and rewrites `sub` paths in every other program of the
 * project that is NOT in `openPaths` (open programs are fixed through edit ops by the renderer, using
 * `renameProgramRefs`, so the undo history stays whole).
 */
export async function renameProgramInProject(project: { doc: ProjectDoc; path: string }, oldAbs: string, newName: string, openPaths: string[] = []): Promise<RenameResult> {
  const dir = dirname(project.path);
  const newAbs = join(dirname(oldAbs), programFileName(newName));
  if (newAbs === oldAbs) return { doc: project.doc, newPath: oldAbs, updated: [] };
  if (await exists(newAbs)) throw new Error(`A file named ${basename(newAbs)} already exists in that folder.`);
  const oldRel = toPosix(relative(dir, oldAbs));
  if (!project.doc.programs.includes(oldRel)) throw new Error(`${basename(oldAbs)} is not in this project.`);
  await fsp.rename(oldAbs, newAbs);
  if (await exists(`${oldAbs}.bak`)) await fsp.rename(`${oldAbs}.bak`, `${newAbs}.bak`);
  const newRel = toPosix(relative(dir, newAbs));
  const programs = project.doc.programs.map((p) => (p === oldRel ? newRel : p));

  const open = new Set(openPaths.map((p) => resolve(p)));
  const docs: Record<string, ProgramDoc> = {};
  for (const rel of programs) {
    const abs = resolve(dir, rel);
    if (abs === resolve(newAbs) || open.has(abs)) continue;
    const parsed = parseProgram(await fsp.readFile(abs, 'utf8').catch(() => ''));
    if (parsed.ok) docs[abs] = parsed.doc;
  }
  const edits = renameProgramRefs(docs, oldAbs, newAbs);
  const updated: string[] = [];
  for (const [abs, ops] of Object.entries(edits)) {
    await writeAtomic(abs, serializeProgram(ops.reduce(applyOp, docs[abs])));
    updated.push(abs);
  }
  // The renamed program's own subs are relative to its folder, which a same-folder rename does not change.
  return { doc: { ...project.doc, programs }, newPath: newAbs, updated };
}

/** Removes a program from the project list. The file stays on disk. */
export function removeProgramFromProject(project: { doc: ProjectDoc; path: string }, abs: string): ProjectDoc {
  const rel = toPosix(relative(dirname(project.path), abs));
  if (!project.doc.programs.includes(rel)) throw new Error(`${basename(abs)} is not in this project.`);
  return { ...project.doc, programs: project.doc.programs.filter((p) => p !== rel) };
}

function* subPaths(d: ProgramDoc['diagram']): Generator<string> {
  for (const n of d.nodes) {
    if (n.kind === 'sub' && typeof n.config.path === 'string') yield n.config.path;
    for (const f of n.frames ?? []) yield* subPaths(f.diagram);
  }
}

/**
 * Subprograms the project's programs call that live outside the project folder (transitively).
 * Files that are missing or unreadable are listed with `missing: true`.
 */
export async function findDependencies(project: { doc: ProjectDoc; path: string }): Promise<{ path: string; missing: boolean }[]> {
  const dir = resolve(dirname(project.path));
  // path.relative, not '/': Windows paths use '\'.
  const inside = (abs: string): boolean => { const rel = relative(dir, abs); return !rel.startsWith('..') && !isAbsolute(rel); };
  const seen = new Set<string>(project.doc.programs.map((p) => resolve(dir, p)));
  const queue = [...seen];
  const out: { path: string; missing: boolean }[] = [];
  while (queue.length) {
    const abs = queue.shift()!;
    const parsed = parseProgram(await fsp.readFile(abs, 'utf8').catch(() => ''));
    if (!parsed.ok) continue;
    for (const rel of subPaths(parsed.doc.diagram)) {
      if (extname(rel) !== '.lfp') continue;
      const target = resolve(dirname(abs), rel);
      if (seen.has(target)) continue;
      seen.add(target);
      if (!inside(target)) out.push({ path: target, missing: !(await exists(target)) });
      queue.push(target);
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

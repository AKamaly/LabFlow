// Loads a project and every program it lists, for the analyze and test commands.
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseProgram, parseProject } from '../shared/model/schema';
import type { ProgramDoc, ProjectDoc } from '../shared/model/types';

export interface Loaded { project: ProjectDoc; dir: string; docs: Record<string, ProgramDoc>; problems: string[] }

/** `arg` is a .lfproj file, or a folder holding exactly one. Programs that cannot be read are listed in `problems`. */
export async function loadProject(arg: string): Promise<Loaded | { error: string }> {
  let file = resolve(arg);
  try {
    if ((await stat(file)).isDirectory()) {
      const found = (await readdir(file)).filter((f) => f.endsWith('.lfproj'));
      if (found.length !== 1) return { error: found.length ? `Several projects in ${file}. Name one.` : `No .lfproj file in ${file}.` };
      file = join(file, found[0]);
    }
  } catch {
    return { error: `Cannot find ${file}.` };
  }
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    return { error: `Cannot read ${file}: ${(e as Error).message}` };
  }
  const parsed = parseProject(text);
  if (!parsed.ok) return { error: `${file}: ${parsed.error}` };
  const dir = dirname(file);
  const docs: Record<string, ProgramDoc> = {};
  const problems: string[] = [];
  for (const listed of parsed.doc.programs) {
    const abs = resolve(dir, listed);
    try {
      const r = parseProgram(await readFile(abs, 'utf8'));
      if (r.ok) docs[abs] = r.doc;
      else problems.push(`${listed}: ${r.error}`);
    } catch (e) {
      problems.push(`${listed}: cannot read the file (${(e as Error).message})`);
    }
  }
  return { project: parsed.doc, dir, docs, problems };
}

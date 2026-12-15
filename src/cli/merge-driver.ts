// The git merge driver for .lfp files: `lf merge-driver %O %A %B`.
// Merges base (%O), ours (%A) and theirs (%B), writes the result into %A, and returns the exit code:
// 0 for a clean merge, 1 for conflicts or any file it cannot merge (git treats 1 as "left for you to resolve").
import { readFile } from 'node:fs/promises';
import { writeAtomic } from '../main/files';
import { mergePrograms } from '../shared/model/merge';
import { newProgram, parseProgram, serializeProgram } from '../shared/model/schema';
import type { ProgramDoc } from '../shared/model/types';

export interface Io { out: (s: string) => void; err: (s: string) => void }

async function load(path: string, label: string): Promise<{ ok: true; doc: ProgramDoc | null } | { ok: false; error: string }> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    return { ok: false, error: `Cannot read the ${label} file ${path}: ${(e as Error).message}` };
  }
  if (text.trim() === '') return { ok: true, doc: null };
  const r = parseProgram(text);
  return r.ok ? { ok: true, doc: r.doc } : { ok: false, error: `The ${label} file ${path}: ${r.error}` };
}

export async function runMergeDriver(args: string[], io: Io): Promise<number> {
  if (args.length < 3) {
    io.err('Usage: lf merge-driver <base> <ours> <theirs>\n');
    return 1;
  }
  const [basePath, oursPath, theirsPath] = args;
  const [b, o, t] = await Promise.all([load(basePath, 'base'), load(oursPath, 'ours'), load(theirsPath, 'theirs')]);
  for (const r of [b, o, t]) {
    if (!r.ok) { io.err(`${r.error}\n`); return 1; }
  }
  const ours = (o as { doc: ProgramDoc | null }).doc;
  const theirs = (t as { doc: ProgramDoc | null }).doc;
  if (!ours || !theirs) {
    io.err('Cannot merge: the ours or theirs file is empty.\n');
    return 1;
  }
  // No common ancestor (both sides added the file): merge against an empty program.
  const base = (b as { doc: ProgramDoc | null }).doc ?? { ...newProgram(ours.name), id: ours.id };
  const { doc, conflicts } = mergePrograms(base, ours, theirs);
  await writeAtomic(oursPath, serializeProgram(doc));
  if (conflicts.length === 0) return 0;
  io.err(`${conflicts.length} conflict${conflicts.length === 1 ? '' : 's'}, kept ours:\n`);
  for (const c of conflicts) io.err(`  ${c.path}: ours ${JSON.stringify(c.ours) ?? 'removed'}, theirs ${JSON.stringify(c.theirs) ?? 'removed'}\n`);
  return 1;
}

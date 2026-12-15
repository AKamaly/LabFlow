// Main-side help functions: load the guides and node reference, list the examples, and copy an example into
// the user's Examples folder before it is opened. help-ipc.ts wires these to IPC.
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { parseGuide, parseNodeReference, type Guide, type RefNode } from '../shared/help/content';
import type { ExampleEntry } from '../shared/help/examples';
import { subprogramPaths } from '../shared/help/examples';
import { parseProgram } from '../shared/model/schema';

export interface HelpContent { guides: Guide[]; nodes: RefNode[]; referenceText: string }

/** `root` is the app folder that holds docs/help and docs/node-reference.md (the repo in dev, the resources folder packaged). */
export async function loadHelpContent(root: string): Promise<HelpContent> {
  const dir = join(root, 'docs', 'help');
  const names = (await readdir(dir)).filter((f) => f.endsWith('.md')).sort();
  const guides = await Promise.all(names.map(async (n) => parseGuide(n, await readFile(join(dir, n), 'utf8'))));
  guides.sort((a, b) => a.order - b.order);
  let referenceText = '';
  try { referenceText = await readFile(join(root, 'docs', 'node-reference.md'), 'utf8'); } catch { /* the reference is optional at runtime */ }
  return { guides, nodes: parseNodeReference(referenceText), referenceText };
}

export async function listExamples(examplesDir: string): Promise<ExampleEntry[]> {
  const raw = JSON.parse(await readFile(join(examplesDir, 'index.json'), 'utf8')) as unknown;
  if (!Array.isArray(raw)) throw new Error('examples/index.json must be a list.');
  return raw.map((e, i) => {
    const o = e as Partial<ExampleEntry>;
    if (typeof o.path !== 'string' || typeof o.title !== 'string') throw new Error(`examples/index.json entry ${i} needs a path and a title.`);
    return { path: o.path, title: o.title, tags: Array.isArray(o.tags) ? o.tags.map(String) : [], description: String(o.description ?? '') };
  });
}

export function userExamplesDir(home = homedir()): string {
  return join(home, 'Documents', 'LabFlow', 'Examples');
}

/**
 * Copies an example, and any subprograms it calls, into `destDir` and returns the copy's path. A file that is already
 * there is left alone, so edits a user made to their copy are never overwritten.
 */
export async function copyExample(examplesDir: string, destDir: string, entryPath: string): Promise<string> {
  const root = resolve(examplesDir);
  const copyOne = async (rel: string, seen: Set<string>): Promise<void> => {
    const from = resolve(root, rel);
    if (from !== root && !from.startsWith(root + sep)) throw new Error(`"${rel}" is outside the examples folder.`);
    if (seen.has(from)) return;
    seen.add(from);
    const to = join(destDir, rel);
    await mkdir(dirname(to), { recursive: true });
    const exists = await stat(to).then(() => true, () => false);
    if (!exists) await copyFile(from, to);
    const parsed = parseProgram(await readFile(from, 'utf8'));
    if (parsed.ok) for (const sub of subprogramPaths(parsed.doc)) await copyOne(join(dirname(rel), sub), seen);
  };
  await mkdir(destDir, { recursive: true });
  await copyOne(entryPath, new Set());
  return join(destDir, entryPath);
}

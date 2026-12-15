// Finds a program's document for a path listed in a project. Programs are keyed by whatever the caller loaded them
// under (an absolute path in the CLI, the project-relative path in tests), so a listed path matches an exact key first,
// then a key that ends with it. When `dir` (the project folder) is given, `dir/listed` is tried before those.
import type { ProgramDoc } from '../shared/model/types';
import { resolvePath } from './exec';

export function lookupDoc(docs: Record<string, ProgramDoc>, listed: string, dir?: string): { key: string; doc: ProgramDoc } | undefined {
  const clean = listed.replace(/^\.\//, '');
  if (dir !== undefined) {
    const abs = resolvePath(dir, clean);
    if (docs[abs]) return { key: abs, doc: docs[abs] };
  }
  if (docs[listed]) return { key: listed, doc: docs[listed] };
  if (docs[clean]) return { key: clean, doc: docs[clean] };
  const hit = Object.keys(docs).find((k) => k.endsWith(`/${clean}`));
  return hit ? { key: hit, doc: docs[hit] } : undefined;
}

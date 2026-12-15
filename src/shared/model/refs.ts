// Fixes `sub` node paths when a program file is renamed or moved. Pure; posix and Windows paths.
import { isAbsPath, parentDir, relativePath, resolvePath } from './paths';
import type { Diagram, EditOp, FramePath, ProgramDoc } from './types';

export { relativePath };

/** '' for a path with no folder part, else its folder (Windows paths too, see paths.ts). */
const dirOf = (p: string): string => (parentDir(p) === '/' ? '' : parentDir(p));

/** Folds '.' and '..' of an absolute path. */
const normalize = (p: string): string => resolvePath('', isAbsPath(p) ? p : `/${p}`);

/** Node kinds whose config.path names another program (or a .lfpoly), relative to the calling program. */
const PATH_KINDS = new Set(['sub', 'poly', 'prog.start', 'prog.wait']);

function* subNodes(d: Diagram, frame: FramePath): Generator<{ frame: FramePath; id: string; path: string }> {
  for (const n of d.nodes) {
    if (PATH_KINDS.has(n.kind) && typeof n.config.path === 'string') yield { frame, id: n.id, path: n.config.path };
    for (const f of n.frames ?? []) yield* subNodes(f.diagram, frame === '' ? `${n.id}/${f.id}` : `${frame}/${n.id}/${f.id}`);
  }
}

/**
 * `docs` maps each open program's absolute path to its doc. Returns, per referencing program path, the
 * `setNodeConfig` ops that repoint every `sub` node whose path resolved to `oldAbs` at `newAbs`.
 * Programs with no such node are absent from the result.
 */
export function renameProgramRefs(docs: Record<string, ProgramDoc>, oldAbs: string, newAbs: string): Record<string, EditOp[]> {
  const target = normalize(oldAbs);
  const result: Record<string, EditOp[]> = {};
  for (const [abs, doc] of Object.entries(docs)) {
    const dir = dirOf(abs);
    const ops: EditOp[] = [];
    for (const s of subNodes(doc.diagram, '')) {
      if (normalize(resolvePath(dir, s.path)) !== target) continue;
      ops.push({ op: 'setNodeConfig', frame: s.frame, id: s.id, config: { path: relativePath(dir, newAbs) } });
    }
    if (ops.length) result[abs] = ops;
  }
  return result;
}

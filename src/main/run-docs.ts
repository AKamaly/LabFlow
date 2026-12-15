// Compile and run inputs built from the docs main has open (I12). No Electron here, so it unit-tests.
// Program keys are the doc's absolute path, or `untitled:<docId>` for a doc that was never saved. The compiler
// reports errors under that key, and the renderer's compileErrorsFor matches it.
import fs from 'node:fs';
import { compile } from '../engine/compile';
import type { CompileOptions } from '../engine/compile-ext';
import { dirOf, resolvePath } from '../engine/exec';
import type { NodeRegistry } from '../engine/registry';
import type { CompileSummary } from '../shared/ipc';
import { parseProgram } from '../shared/model/schema';
import { parseClass } from '../shared/model/classdoc';
import { parsePoly } from '../shared/model/poly';
import { parseTypeDef, typedefClosure, typedefPathsOf, type TypeDefDoc, type TypeGetter } from '../shared/model/typedef';
import type { DiagramNode, ProgramDoc } from '../shared/model/types';

export type DocResolver = (key: string) => ProgramDoc | undefined;

export function docKey(docId: string, path: string | null): string {
  return path ?? `untitled:${docId}`;
}

/**
 * Reads a document the compiler may ask for by path: a program, or (shell integration 2) a class (.lfclass) or a
 * polymorphic program (.lfpoly). The compiler checks the shape of the last two itself, so they ride in the same
 * doc map. Undefined when the file is missing or does not parse.
 */
export function readProgramSync(path: string, read: (p: string) => string = (p) => fs.readFileSync(p, 'utf8')): ProgramDoc | undefined {
  try {
    const text = read(path);
    if (path.endsWith('.lfclass')) {
      const r = parseClass(text);
      return r.ok ? (r.doc as unknown as ProgramDoc) : undefined;
    }
    if (path.endsWith('.lfpoly')) {
      const r = parsePoly(text);
      return r.ok ? (r.doc as unknown as ProgramDoc) : undefined;
    }
    const r = parseProgram(text);
    return r.ok ? r.doc : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Open docs win over the disk, so an unsaved edit to a subprogram is what runs. Disk reads are cached for the
 * life of the resolver (one compile or one run).
 */
export function makeDocResolver(open: Map<string, ProgramDoc>, readDisk: (path: string) => ProgramDoc | undefined = readProgramSync): DocResolver {
  const cache = new Map<string, ProgramDoc | undefined>();
  return (key) => {
    const hit = open.get(key);
    if (hit) return hit;
    if (key.startsWith('untitled:')) return undefined;
    if (!cache.has(key)) cache.set(key, readDisk(key));
    return cache.get(key);
  };
}

/** The compile result without the ExecGraph, which holds functions and Maps and never crosses IPC. */
export function compileSummary(root: string, getDoc: DocResolver, reg: NodeRegistry, getType?: TypeGetter | CompileOptions): CompileSummary {
  const opts = typeof getType === 'function' ? { getType } : getType;
  const r = compile(root, getDoc, reg, opts);
  return r.ok ? { ok: true, graph: null, coercions: r.coercions } : { ok: false, errors: r.errors, coercions: r.coercions };
}

/** The root doc and every subprogram it reaches, keyed by absolute path, for the engine's run request. */
export function collectRunDocs(root: string, getDoc: DocResolver): Record<string, ProgramDoc> {
  const out: Record<string, ProgramDoc> = {};
  const visit = (key: string) => {
    if (key in out) return;
    const doc = getDoc(key);
    if (!doc) return;
    out[key] = doc;
    const dir = dirOf(key);
    const walk = (nodes: DiagramNode[]) => {
      for (const n of nodes) {
        if (n.kind === 'sub' && typeof n.config['path'] === 'string') visit(resolvePath(dir, n.config['path']));
        for (const f of n.frames ?? []) walk(f.diagram.nodes);
      }
    };
    // A class or polymorphic file the resolver also serves has no diagram to walk.
    walk(doc.diagram?.nodes ?? []);
  };
  visit(root);
  return out;
}

/** Reads `.lftype` files from disk, cached for the life of the loader (one compile or one run). */
export function makeTypeLoader(readDisk: (path: string) => string | undefined = (p) => {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return undefined;
  }
}): TypeGetter {
  const cache = new Map<string, TypeDefDoc | undefined>();
  return (path) => {
    if (!cache.has(path)) {
      const text = readDisk(path);
      const r = text === undefined ? null : parseTypeDef(text);
      cache.set(path, r?.ok ? r.doc : undefined);
    }
    return cache.get(path);
  };
}

/** I22: every typedef the run's programs use, by absolute path, for the run request's `types`. */
export function runTypes(docs: Record<string, ProgramDoc>, load: TypeGetter): Record<string, TypeDefDoc> {
  const paths = Object.entries(docs).flatMap(([key, doc]) => typedefPathsOf(doc, key.startsWith('untitled:') ? '' : dirOf(key)));
  return typedefClosure(paths, load);
}

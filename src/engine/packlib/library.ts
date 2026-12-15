// Building, reading and resolving packed libraries (.lfpack-lib).
// A library is a zip: library.json (the manifest), programs/<path>.json (compiled programs) and, only with
// includeSource, source/<path> (the .lfp files). Callers reach a program as a `sub` node whose path is
// `<library file>/<program path>`; only exported programs can be called, and none can be edited.
import { checkManifest, MANIFEST_NAME, PACKLIB_FORMAT, splitLibraryPath, type PackLibExport, type PackLibManifest }
  from '../../shared/model/packlib';
import { SEMVER, serializeProgram } from '../../shared/model/schema';
import type { ProgramDoc } from '../../shared/model/types';
import { compile } from '../compile';
import type { Prebuilt } from '../compile-ext';
import type { ExecProgram } from '../exec';
import { dirOf } from '../exec';
import { baseName, isWinAbsPath, resolvePath } from '../../shared/model/paths';
import { LABFLOW_VERSION } from '../nodes/reports';
import type { NodeRegistry } from '../registry';
import { PackLibError } from './errors';
import { decodeProgram, encodeProgram, type EncodeContext } from './serialize';
import { readZip, writeZip, type ZipEntry } from './zip';

export interface BuildOptions {
  name: string;
  /** x.y.z */
  libraryVersion: string;
  /** The oldest LabFlow that may load it. Default: this LabFlow's version. */
  minLabFlow?: string;
  /** The library's source folder: exported paths are relative to it. */
  root: string;
  /** Absolute paths of the programs callers may use. Their subprograms are packed too, but not exported. */
  programs: string[];
  includeSource?: boolean;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** `abs` relative to `root` with '/' separators (the form stored in the library), or null when it is outside. */
function relUnder(root: string, abs: string): string | null {
  // Windows paths ('C:\lib\a.lfp') compare with either separator.
  const win = isWinAbsPath(root) || isWinAbsPath(abs);
  const norm = (p: string) => (win ? p.replace(/\\/g, '/') : p);
  const r = norm(root).endsWith('/') ? norm(root) : `${norm(root)}/`;
  return norm(abs).startsWith(r) ? norm(abs).slice(r.length) : null;
}

export function buildPackedLib(opts: BuildOptions, getDoc: (absPath: string) => ProgramDoc | undefined, reg: NodeRegistry): Uint8Array {
  if (!opts.name.trim()) throw new PackLibError('Give the library a name.');
  if (!SEMVER.test(opts.libraryVersion)) throw new PackLibError('The library version must look like 1.0.0.');
  const minLabFlow = opts.minLabFlow ?? LABFLOW_VERSION;
  if (!SEMVER.test(minLabFlow)) throw new PackLibError('The minimum LabFlow version must look like 0.1.0.');
  if (!opts.programs.length) throw new PackLibError('Choose at least one program to share from the library.');

  const deps = new Map<string, string>();
  const used = new Set<string>();
  const relOf = (abs: string): string => {
    const r = relUnder(opts.root, abs);
    if (r !== null) return r;
    let d = deps.get(abs);
    if (!d) {
      const base = baseName(abs) || 'program.lfp';
      d = `_deps/${base}`;
      for (let i = 2; used.has(d); i++) d = `_deps/${i}-${base}`;
      used.add(d);
      deps.set(abs, d);
    }
    return d;
  };

  const all = new Map<string, ExecProgram>();
  const exports: PackLibExport[] = [];
  for (const abs of opts.programs) {
    if (relUnder(opts.root, abs) === null) throw new PackLibError(`${abs} is not inside the library folder ${opts.root}.`);
    const c = compile(abs, getDoc, reg);
    if (!c.ok) {
      const e = c.errors[0];
      throw new PackLibError(`${relOf(e.program)}: ${e.message}`);
    }
    const graph = c.graph as unknown as { programs: Map<string, ExecProgram> };
    for (const [p, prog] of graph.programs) all.set(p, prog);
    const prog = graph.programs.get(abs)!;
    const port = (id: string) => {
      const it = prog.items.get(id)!;
      return { id, label: it.label, type: it.type };
    };
    exports.push({ path: relOf(abs), name: prog.doc.name, description: prog.doc.description,
      connector: { inputs: prog.doc.connector.inputs.map(port), outputs: prog.doc.connector.outputs.map(port) },
      icon: { text: prog.doc.icon.text, glyph: prog.doc.icon.glyph } });
  }

  const cx: EncodeContext = { relOf, includeSource: !!opts.includeSource, kinds: new Set() };
  const entries: ZipEntry[] = [];
  for (const prog of all.values()) {
    const rel = relOf(prog.path);
    entries.push({ name: `programs/${rel}.json`, data: enc.encode(JSON.stringify(encodeProgram(prog, cx))) });
    if (opts.includeSource) entries.push({ name: `source/${rel}`, data: enc.encode(serializeProgram(prog.doc)) });
  }
  const manifest: PackLibManifest = {
    format: PACKLIB_FORMAT, version: 1, name: opts.name.trim(), libraryVersion: opts.libraryVersion, minLabFlow,
    builtWith: LABFLOW_VERSION, includeSource: !!opts.includeSource, exports, programs: [...all.values()].map((p) => relOf(p.path)),
    nodeKinds: [...cx.kinds].sort(),
  };
  entries.unshift({ name: MANIFEST_NAME, data: enc.encode(JSON.stringify(manifest, null, 2) + '\n') });
  return writeZip(entries);
}

export interface LoadOptions {
  /** This LabFlow's version. Default LABFLOW_VERSION. */
  labflowVersion?: string;
  /** The lowest library version the project accepts. */
  wantVersion?: string;
}

export interface LoadedLibrary {
  manifest: PackLibManifest;
  /** Every program inside, by absolute path `<library>/<path>`. */
  programs: Map<string, ExecProgram>;
  /** Absolute paths of the exported programs. */
  exports: Set<string>;
}

/** Reads the manifest only (for the project tree): no programs are decoded. */
export function readPackedLibManifest(bytes: Uint8Array, opts: LoadOptions = {}): PackLibManifest {
  const files = readZip(bytes);
  const m = files.get(MANIFEST_NAME);
  if (!m) throw new PackLibError('This file is not a LabFlow packed library (it has no library.json).');
  const r = checkManifest(dec.decode(m), opts.labflowVersion ?? LABFLOW_VERSION, opts.wantVersion);
  if (!r.ok) throw new PackLibError(r.error);
  return r.manifest;
}

export function readPackedLib(bytes: Uint8Array, libraryAbs: string, reg: NodeRegistry, opts: LoadOptions = {}): LoadedLibrary {
  const files = readZip(bytes);
  const m = files.get(MANIFEST_NAME);
  if (!m) throw new PackLibError('This file is not a LabFlow packed library (it has no library.json).');
  const r = checkManifest(dec.decode(m), opts.labflowVersion ?? LABFLOW_VERSION, opts.wantVersion);
  if (!r.ok) throw new PackLibError(r.error);
  const manifest = r.manifest;
  const missing = manifest.nodeKinds.filter((k) => !reg.get(k));
  if (missing.length) {
    throw new PackLibError(`${manifest.name} needs ${missing.length === 1 ? 'the node' : 'nodes'} ${missing.join(', ')}, `
      + `which this LabFlow does not have.`);
  }
  // A Windows library path joins with its own separator, so the keys match the callers' resolvePath results.
  const absOf = (rel: string) => (isWinAbsPath(libraryAbs) ? resolvePath(libraryAbs, rel) : `${libraryAbs}/${rel}`);
  const cx = { absOf, dir: dirOf(libraryAbs), reg };
  const programs = new Map<string, ExecProgram>();
  for (const rel of manifest.programs) {
    const data = files.get(`programs/${rel}.json`);
    if (!data) throw new PackLibError(`${manifest.name} is damaged: the program ${rel} is missing.`);
    let raw: unknown;
    try {
      raw = JSON.parse(dec.decode(data));
    } catch {
      throw new PackLibError(`${manifest.name} is damaged: the program ${rel} is not readable.`);
    }
    const prog = decodeProgram(raw, cx);
    programs.set(prog.path, prog);
  }
  return { manifest, programs, exports: new Set(manifest.exports.map((e) => absOf(e.path))) };
}

export interface ResolverOptions {
  labflowVersion?: string;
  /** The version the project asks for, per library file (from ProjectDoc.libraries). */
  wantVersion?(libraryAbs: string): string | undefined;
}

/**
 * The compiler's `prebuilt` hook for packed libraries: answers `<x>.lfpack-lib/<program>` paths. Each library
 * file is read and decoded once per resolver (make one per run).
 */
export function packedLibResolver(readFile: (absPath: string) => Uint8Array | undefined, reg: NodeRegistry,
  opts: ResolverOptions = {}): (absPath: string) => Prebuilt | undefined {
  const cache = new Map<string, LoadedLibrary | { error: string }>();
  return (absPath) => {
    const split = splitLibraryPath(absPath);
    if (!split) return undefined;
    let lib = cache.get(split.library);
    if (!lib) {
      try {
        const bytes = readFile(split.library);
        lib = bytes ? readPackedLib(bytes, split.library, reg, { labflowVersion: opts.labflowVersion, wantVersion: opts.wantVersion?.(split.library) })
          : { error: `the packed library ${split.library} was not found.` };
      } catch (e) {
        lib = { error: e instanceof Error ? e.message : String(e) };
      }
      cache.set(split.library, lib);
    }
    if ('error' in lib) return { error: lib.error };
    if (!lib.exports.has(absPath)) {
      return { error: `${split.inner} is not one of the programs ${lib.manifest.name} shares. `
        + `It shares ${lib.manifest.exports.map((e) => e.path).join(', ')}.` };
    }
    return { main: lib.programs.get(absPath)!, programs: [...lib.programs.values()] };
  };
}

// Shell integration 2: what one compile in main reads, so the engine gets exactly that (merged lanes lang2, lang3,
// lang4). Main compiles before every run; the doc reader here records every document the compiler asked for
// (programs, .lfclass classes and their methods, .lfpoly polymorphic programs), the shared values files it read and
// the packed libraries the project pins. The run request then carries the same set, so the engine's compile sees
// what main's did.
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { CompileOptions } from '../engine/compile-ext';
import { packedLibResolver } from '../engine/packlib';
import type { NodeRegistry } from '../engine/registry';
import { parseGlobals, type GlobalsDoc } from '../shared/model/globals';
import type { ProgramDoc, ProjectDoc } from '../shared/model/types';
import { makeTypeLoader, type DocResolver } from './run-docs';
import type { TypeGetter } from '../shared/model/typedef';

/** File reads for one compile. Default: the disk. */
export interface RunContextIo {
  readText(path: string): string | undefined;
  readBytes(path: string): Uint8Array | undefined;
}

const diskIo: RunContextIo = {
  readText: (p) => {
    try {
      return fs.readFileSync(p, 'utf8');
    } catch {
      return undefined;
    }
  },
  readBytes: (p) => {
    try {
      return new Uint8Array(fs.readFileSync(p));
    } catch {
      return undefined;
    }
  },
};

export interface RunContext {
  /** Records every document it returns. */
  getDoc: DocResolver;
  options: CompileOptions & { getType: TypeGetter };
  /** Every document the compile read, by absolute path or untitled key. */
  docs(): Record<string, ProgramDoc>;
  /** The shared values files the compile read. */
  globals(): Record<string, GlobalsDoc>;
  /** The lowest version the project accepts, per packed library file. */
  libraries(): Record<string, string>;
}

export function runContext(base: DocResolver, reg: NodeRegistry, project: { doc: ProjectDoc; path: string } | null,
  io: RunContextIo = diskIo): RunContext {
  const seen = new Map<string, ProgramDoc>();
  const globals = new Map<string, GlobalsDoc | undefined>();
  const projectDir = project ? dirname(project.path) : null;
  const libraries: Record<string, string> = {};
  for (const l of project?.doc.libraries ?? []) if (l.version && projectDir) libraries[resolve(projectDir, l.path)] = l.version;
  const getDoc: DocResolver = (key) => {
    const d = base(key);
    if (d) seen.set(key, d);
    return d;
  };
  return {
    getDoc,
    options: {
      getType: makeTypeLoader(io.readText),
      globals: (abs) => {
        if (!globals.has(abs)) {
          const text = io.readText(abs);
          const r = text === undefined ? null : parseGlobals(text);
          globals.set(abs, r && r.ok ? r.doc : undefined);
        }
        return globals.get(abs);
      },
      prebuilt: packedLibResolver(io.readBytes, reg, { wantVersion: (lib) => libraries[lib] }),
    },
    docs: () => Object.fromEntries(seen),
    globals: () => Object.fromEntries([...globals].filter((e): e is [string, GlobalsDoc] => !!e[1])),
    libraries: () => ({ ...libraries }),
  };
}

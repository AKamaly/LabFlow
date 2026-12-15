// The table of structure kinds that live in their own modules. The compiler (buildNode) and the structure
// runner (runStructure) look kinds up here; nothing else in the engine core knows about them.
// Other lanes add a kind with registerStructureKind (or by appending to BUILT_IN below).
import type { StructureKindDef, Symbols } from './api';
import { progStart, progWait } from './async-call';
import { disableAlways, disableCond } from './disable';
import { inPlace } from './inplace';
import { polyCall } from './poly';
import { timedLoop } from './timed-loop';

const BUILT_IN: StructureKindDef[] = [timedLoop, disableCond, disableAlways, inPlace, polyCall, progStart, progWait];

const kinds = new Map<string, StructureKindDef>(BUILT_IN.map((k) => [k.kind, k]));

export function structureKind(kind: string): StructureKindDef | undefined {
  return kinds.get(kind);
}

export function registerStructureKind(def: StructureKindDef): void {
  if (kinds.has(def.kind)) throw new Error(`Structure kind "${def.kind}" is already registered.`);
  kinds.set(def.kind, def);
}

/** Kinds the compiler handles through this table (for the editors). */
export function structureKindIds(): string[] {
  return [...kinds.keys()];
}

/** The host platform as a TARGET symbol value. */
export function hostTarget(): string {
  const p = (globalThis as { process?: { platform?: string } }).process?.platform ?? '';
  return p === 'darwin' ? 'mac' : p === 'win32' ? 'windows' : p || 'unknown';
}

/** Symbols every compile has unless the project overrides them. */
export function defaultSymbols(): Symbols {
  return { TARGET: hostTarget() };
}

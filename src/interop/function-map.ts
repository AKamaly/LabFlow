// The function map: LabVIEW function names to LabFlow node kinds, with port mappings.
// The data lives in interop/function-map.json. Entries are keyed by the function's public name, as documented in
// the online help. primId and viLibPath stay empty until licensed fixtures fill them (docs/interop/LEGAL.md); a
// library VI is mapped by its name and is never read or translated.
//
// Port convention: `from` is the terminal ordinal within its direction (`dir`), in the documented terminal order.
// Growable functions list their first growable inputs and say where growth starts in `variadic`.
//
// LabVIEW is a trademark of National Instruments.
import data from '../../interop/function-map.json';
import { declaredPorts, parseConfig, type NodeRegistry } from '../engine/registry';

export type Fidelity = 'exact' | 'close' | 'partial';

export interface MapPort {
  /** Terminal ordinal within its direction. */
  from: number;
  dir: 'in' | 'out';
  /** LabFlow port id. */
  to: string;
  /** The terminal's documented name. */
  name?: string;
}

export interface MapEntry {
  source: { primId?: number; viLibPath?: string; name: string };
  target: { kind: string; config?: Record<string, unknown> };
  ports: MapPort[];
  fidelity: Fidelity;
  notes?: string;
  /** Inputs whose constant value moves into a node setting. */
  configFrom?: { from: number; key: string; name?: string }[];
  /** Growable inputs: input ordinals from `from` up map to `<prefix><n>`; `countKey` gets the number of them. */
  variadic?: { from: number; prefix: string; countKey?: string };
  /** Records: element ports come from the terminal names and the record type. */
  shape?: 'bundle' | 'unbundle';
  /**
   * Library VIs called from real files: their terminals are read by connector slot, not in documented order
   * (FORMAT-NOTES.md 3.7.6). Here `from` is the slot number. A call read by slot maps only through this list; an
   * entry without it is not applied to such a call.
   */
  slotPorts?: MapPort[];
  /** The node's type setting is the decoded type of the first of these terminals whose type is known. */
  typeFrom?: { dir: 'in' | 'out'; from: number }[];
  /** Inputs that give only a type (read through typeFrom): their wires are not carried over, and that is expected. */
  typeOnly?: number[];
  /** Outputs that give back an input unchanged (a duplicate refnum or variant): wires from `to` start at `from`'s source. */
  passThrough?: { from: number; to: number }[];
  /**
   * An error in the node does not take: an err.merge node gives the error out terminal mapped to `port`, with the
   * incoming error (input `from`) first and the node's own error second.
   */
  mergeError?: { from: number; port: string };
  /** The entry is not applied (the call stays unmapped) when this terminal's decoded type has this kind. */
  skipWhen?: { dir: 'in' | 'out'; from: number; k: string }[];
  /**
   * The entry is applied only when each of these terminals has a decoded type of one of the kinds listed (a list is
   * written `array<kind>`, as typeKey gives it); otherwise the call stays unmapped. For targets that take fewer types
   * than the source function.
   */
  onlyWhen?: { dir: 'in' | 'out'; from: number; k: string[] }[];
}

/** A type's kind for onlyWhen: its kind, or `array<kind of the element>` for a list. */
export function typeKey(t: { k: string; of?: { k: string } } | undefined): string {
  if (!t) return 'void';
  return t.k === 'array' && t.of ? `array<${t.of.k}>` : t.k;
}

/** Lower case, trimmed, without a .vi or .vim suffix. */
export function normalizeName(n: string): string {
  return n.trim().toLowerCase().replace(/\.vim?$/, '');
}

function baseName(p: string): string {
  return p.split(/[\\/:]/).pop() ?? p;
}

export class FunctionMap {
  private byPrim = new Map<number, MapEntry>();
  private byPath = new Map<string, MapEntry>();
  private byNameMap = new Map<string, MapEntry>();

  constructor(readonly entries: MapEntry[]) {
    for (const e of entries) {
      const name = normalizeName(e.source.name);
      if (!name) throw new Error('Function map: an entry has no source name.');
      if (this.byNameMap.has(name)) throw new Error(`Function map: "${e.source.name}" is listed twice.`);
      this.byNameMap.set(name, e);
      if (e.source.primId !== undefined) {
        if (this.byPrim.has(e.source.primId)) throw new Error(`Function map: primitive id ${e.source.primId} is listed twice.`);
        this.byPrim.set(e.source.primId, e);
      }
      if (e.source.viLibPath !== undefined) {
        const key = e.source.viLibPath.toLowerCase();
        if (this.byPath.has(key)) throw new Error(`Function map: "${e.source.viLibPath}" is listed twice.`);
        this.byPath.set(key, e);
      }
    }
  }

  byPrimId(id: number): MapEntry | undefined {
    return this.byPrim.get(id);
  }

  /** Exact library path when one is recorded, else the VI's own name. */
  byViLibPath(p: string): MapEntry | undefined {
    return this.byPath.get(p.replace(/\\/g, '/').toLowerCase()) ?? this.byName(baseName(p));
  }

  byName(n: string): MapEntry | undefined {
    return this.byNameMap.get(normalizeName(n));
  }

  /** The entry for a decoded function or library call: primitive id first, then library path, then name. */
  lookup(f: { primId?: number; viLibPath?: string; name: string }): MapEntry | undefined {
    return (f.primId !== undefined ? this.byPrimId(f.primId) : undefined)
      ?? (f.viLibPath ? this.byViLibPath(f.viLibPath) : undefined)
      ?? this.byName(f.name);
  }
}

let shared: FunctionMap | undefined;

/** The map shipped in interop/function-map.json. */
export function loadFunctionMap(): FunctionMap {
  shared ??= new FunctionMap((data as { entries: MapEntry[] }).entries);
  return shared;
}

/** The config an entry's node gets before any terminal adds to it (variadic count included). */
export function entryConfig(e: MapEntry, growable = 0): Record<string, unknown> {
  const cfg: Record<string, unknown> = { ...(e.target.config ?? {}) };
  if (e.variadic?.countKey && growable > 0) cfg[e.variadic.countKey] = growable;
  return cfg;
}

/**
 * Checks every entry against the node catalog: the kind exists, the config parses, every port mapping names a real
 * port of that kind, and no terminal or port is mapped twice. Returns one plain line per problem.
 */
export function checkFunctionMap(map: FunctionMap, reg: NodeRegistry): string[] {
  const problems: string[] = [];
  for (const e of map.entries) {
    const who = `"${e.source.name}" -> ${e.target.kind}`;
    const def = reg.get(e.target.kind);
    if (!def) {
      problems.push(`${who}: no node kind ${e.target.kind}.`);
      continue;
    }
    const growable = e.variadic ? e.ports.filter((p) => p.dir === 'in' && p.from >= e.variadic!.from).length : 0;
    const parsed = parseConfig(def, entryConfig(e, growable));
    if (!parsed.ok) {
      problems.push(`${who}: ${parsed.error}`);
      continue;
    }
    const ports = declaredPorts(def, parsed.config);
    const ids = { in: new Set(ports.inputs.map((p) => p.id)), out: new Set(ports.outputs.map((p) => p.id)) };
    const seenFrom = new Set<string>();
    const seenTo = new Set<string>();
    for (const p of e.ports) {
      if (!ids[p.dir].has(p.to)) problems.push(`${who}: ${p.dir === 'in' ? 'input' : 'output'} port "${p.to}" does not exist.`);
      const f = `${p.dir}:${p.from}`;
      if (seenFrom.has(f)) problems.push(`${who}: terminal ${f} is mapped twice.`);
      seenFrom.add(f);
      const t = `${p.dir}:${p.to}`;
      if (seenTo.has(t)) problems.push(`${who}: port ${t} is mapped twice.`);
      seenTo.add(t);
    }
    for (const c of e.configFrom ?? []) {
      if (e.ports.some((p) => p.dir === 'in' && p.from === c.from)) problems.push(`${who}: input ${c.from} is both a port and a setting.`);
    }
    if (e.slotPorts) {
      const slotFrom = new Set<number>();
      const slotTo = new Set<string>();
      for (const p of e.slotPorts) {
        if (!ids[p.dir].has(p.to)) problems.push(`${who}: slot ${p.from} names ${p.dir === 'in' ? 'input' : 'output'} port "${p.to}", which does not exist.`);
        if (slotFrom.has(p.from)) problems.push(`${who}: slot ${p.from} is mapped twice.`);
        slotFrom.add(p.from);
        if (slotTo.has(`${p.dir}:${p.to}`)) problems.push(`${who}: port ${p.dir}:${p.to} is mapped from two slots.`);
        slotTo.add(`${p.dir}:${p.to}`);
      }
    }
    const used = (dir: 'in' | 'out', from: number) => e.ports.some((p) => p.dir === dir && p.from === from);
    for (const t of e.typeOnly ?? []) if (used('in', t)) problems.push(`${who}: input ${t} is both a port and type only.`);
    if (e.typeOnly?.length && !e.typeFrom?.length) problems.push(`${who}: type only inputs need typeFrom.`);
    for (const pt of e.passThrough ?? []) {
      if (used('out', pt.to)) problems.push(`${who}: output ${pt.to} is both a port and a pass through.`);
      if (pt.from === e.mergeError?.from) problems.push(`${who}: input ${pt.from} is both a pass through and the error merged.`);
    }
    if (e.mergeError) {
      if (!ids.out.has(e.mergeError.port)) problems.push(`${who}: the merged error port "${e.mergeError.port}" does not exist.`);
      if (used('in', e.mergeError.from)) problems.push(`${who}: input ${e.mergeError.from} is both a port and the error merged.`);
      if (!e.ports.some((p) => p.dir === 'out' && p.to === e.mergeError!.port)) problems.push(`${who}: no output terminal maps to the merged error port.`);
    }
    for (const o of e.onlyWhen ?? []) if (!o.k.length) problems.push(`${who}: onlyWhen for ${o.dir}:${o.from} lists no kinds.`);
    if (e.fidelity !== 'exact' && !e.notes) problems.push(`${who}: a ${e.fidelity} entry must say what differs.`);
  }
  return problems;
}

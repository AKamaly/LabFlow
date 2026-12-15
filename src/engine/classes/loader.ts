// Loads .lfclass files for one compile: the parent chain, the field layout and the method list, with the
// checks that belong to the class itself (cycles, repeated fields, method connectors, matching overrides).
// Each class is loaded once per compile and its problems are reported once, at the node that first needs it.
import { checkClass, methodPath, parentPath, registerClassDoc, type ClassDoc, type ClassField, type ClassMethod }
  from '../../shared/model/classdoc';
import type { PanelItem, ProgramDoc } from '../../shared/model/types';
import { baseName } from '../../shared/model/paths';
import { typeEquals, typeLabel, type DataType } from '../../shared/types/datatype';
import type { NodeBuildApi } from '../compile-ext';

export interface ClassEntry {
  abs: string;
  doc: ClassDoc;
  name: string;
  parent: ClassEntry | null;
  /** Every field, inherited first, with the class that declares it. */
  fields: Map<string, { field: ClassField; owner: ClassEntry }>;
  /** Own methods by name, with the absolute path of the method program. */
  methods: Map<string, { method: ClassMethod; path: string }>;
  /** Absolute paths of this class's own method programs (private access is allowed only inside these). */
  methodPaths: Set<string>;
}

export interface FoundMethod { owner: ClassEntry; method: ClassMethod; path: string }

const KEY = 'classes:table';

type Slot = ClassEntry | null | 'busy';

function table(api: NodeBuildApi): Map<string, Slot> {
  let t = api.scratch.get(KEY) as Map<string, Slot> | undefined;
  if (!t) api.scratch.set(KEY, (t = new Map()));
  return t;
}

/** Every class loaded so far in this compile. */
export function loadedClasses(api: NodeBuildApi): ClassEntry[] {
  return [...table(api).values()].filter((x): x is ClassEntry => !!x && x !== 'busy');
}

export function displayName(abs: string): string {
  return (baseName(abs) || abs).replace(/\.lfclass$/i, '');
}

/** True when `c` is `ancestor` or inherits from it. */
export function descends(c: ClassEntry, ancestor: ClassEntry): boolean {
  for (let x: ClassEntry | null = c; x; x = x.parent) if (x.abs === ancestor.abs) return true;
  return false;
}

/** The nearest method named `name`, starting at `c` and walking up the parent chain. */
export function findMethod(c: ClassEntry, name: string): FoundMethod | undefined {
  for (let x: ClassEntry | null = c; x; x = x.parent) {
    const m = x.methods.get(name);
    if (m) return { owner: x, method: m.method, path: m.path };
  }
  return undefined;
}

/** Loads a class and its parents. Undefined when it cannot be used (the reason is already reported). */
export function loadClass(api: NodeBuildApi, abs: string): ClassEntry | undefined {
  const t = table(api);
  const hit = t.get(abs);
  if (hit === 'busy') {
    api.error('recursive-subprogram', `The class ${displayName(abs)} inherits from itself. A class cannot be its own parent, directly or through other classes.`);
    return undefined;
  }
  if (hit !== undefined) return hit ?? undefined;
  const raw = api.readDoc(abs);
  if (!raw) {
    t.set(abs, null);
    api.error('missing-subprogram', `${api.title}: the class ${abs} was not found.`);
    return undefined;
  }
  const r = checkClass(raw);
  if (!r.ok) {
    t.set(abs, null);
    api.error('bad-config', `${api.title}: ${displayName(abs)}: ${r.error}`);
    return undefined;
  }
  const doc = r.doc;
  t.set(abs, 'busy');
  let parent: ClassEntry | null = null;
  const pAbs = parentPath(abs, doc);
  if (pAbs) {
    const p = loadClass(api, pAbs);
    if (!p) {
      t.set(abs, null);
      return undefined;
    }
    parent = p;
  }
  registerClassDoc(abs, doc);
  const entry: ClassEntry = { abs, doc, name: doc.name, parent, fields: new Map(parent?.fields ?? []), methods: new Map(), methodPaths: new Set() };
  let ok = true;
  for (const f of doc.fields) {
    const inherited = entry.fields.get(f.name);
    if (inherited) {
      api.error('bad-config', `${doc.name}: the field "${f.name}" is already in ${inherited.owner.name}. Give it another name.`);
      ok = false;
      continue;
    }
    entry.fields.set(f.name, { field: f, owner: entry });
  }
  for (const m of doc.methods) {
    const path = methodPath(abs, m);
    entry.methods.set(m.name, { method: m, path });
    entry.methodPaths.add(path);
  }
  ok = checkMethods(api, entry) && ok;
  t.set(abs, ok ? entry : null);
  return ok ? entry : undefined;
}

// ---- Method checks ------------------------------------------------------------------------

interface Connector { inputs: DataType[]; outputs: DataType[] }

function connectorOf(doc: ProgramDoc): Connector {
  const items = new Map<string, PanelItem>(doc.panel.items.map((i) => [i.id, i]));
  const types = (ids: string[]) => ids.map((id) => items.get(id)?.type ?? { k: 'void' } as DataType);
  return { inputs: types(doc.connector.inputs), outputs: types(doc.connector.outputs) };
}

function isProgramDoc(x: unknown): x is ProgramDoc {
  return !!x && typeof x === 'object' && (x as { format?: unknown }).format === 'labflow.program';
}

/** Describes the first connector difference, or null when the two connectors match (the object slots excepted). */
function connectorDiff(child: Connector, parent: Connector): string | null {
  for (const side of ['inputs', 'outputs'] as const) {
    const a = child[side];
    const b = parent[side];
    const noun = side === 'inputs' ? 'inputs' : 'outputs';
    if (a.length !== b.length) return `it has ${a.length} ${noun} and the parent method has ${b.length}`;
    for (let i = 1; i < a.length; i++) {
      if (!typeEquals(a[i], b[i])) {
        return `${side === 'inputs' ? 'input' : 'output'} ${i + 1} is ${typeLabel(a[i])} here and ${typeLabel(b[i])} in the parent method`;
      }
    }
  }
  return null;
}

function checkMethods(api: NodeBuildApi, c: ClassEntry): boolean {
  let ok = true;
  for (const [name, { method, path }] of c.methods) {
    const doc = api.readDoc(path);
    if (!isProgramDoc(doc)) {
      api.error('missing-subprogram', `${c.name}.${name}: the method program ${path} was not found.`);
      ok = false;
      continue;
    }
    const conn = connectorOf(doc);
    const isMine = (t: DataType | undefined) => t?.k === 'object' && t.class === c.abs;
    if (!isMine(conn.inputs[0]) || !isMine(conn.outputs[0])) {
      api.error('bad-config', `${c.name}.${name}: a method's first input and first output must be a ${c.name} object.`);
      ok = false;
      continue;
    }
    const up = c.parent ? findMethod(c.parent, name) : undefined;
    if (!up) continue;
    if (!up.method.dynamic) {
      api.error('bad-config', `${c.name}.${name}: ${up.owner.name} already has a method named ${name}, and it is not dynamic, so it cannot be overridden. Rename this one.`);
      ok = false;
      continue;
    }
    if (!method.dynamic) {
      api.error('bad-config', `${c.name}.${name} overrides the dynamic method ${up.owner.name}.${name}, so it must be dynamic too.`);
      ok = false;
      continue;
    }
    const pdoc = api.readDoc(up.path);
    if (!isProgramDoc(pdoc)) continue;   // reported when that class was loaded
    const diff = connectorDiff(conn, connectorOf(pdoc));
    if (diff) {
      api.error('type-mismatch', `${c.name}.${name} does not match ${up.owner.name}.${name}: an override needs the same connector types (${diff}).`);
      ok = false;
    }
  }
  return ok;
}

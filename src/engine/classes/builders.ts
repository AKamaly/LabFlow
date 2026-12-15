// Compiles the class nodes (obj.new, obj.get, obj.set, obj.call, obj.cast) through compile-ext.ts. Ports come
// from the .lfclass files: field types for get and set, the method program's connector for call.
import { resolveFrom } from '../../shared/model/classdoc';
import { defaultValue, typeLabel, type DataType } from '../../shared/types/datatype';
import type { NodeBuildApi, NodeBuilder } from '../compile-ext';
import { withArticle } from '../compile';
import type { ExecNode, ExecProgram } from '../exec';
import type { ResolvedPort } from '../registry';
import { callByPosition } from './dispatch';
import { descends, findMethod, loadClass, loadedClasses, type ClassEntry } from './loader';

type Built = { node: ExecNode; ok: boolean };

const ERR: DataType = { k: 'error' };
const objType = (c: ClassEntry): DataType => ({ k: 'object', class: c.abs });

function failed(api: NodeBuildApi): Built {
  return { node: api.node('prim', [], []), ok: false };
}

/** Reads `config.<key>` as a non-empty string, else reports bad settings. */
function configText(api: NodeBuildApi, key: string, what: string): string | undefined {
  const v = api.dn.config[key];
  if (typeof v === 'string' && v.trim()) return v.trim();
  api.error('bad-config', `${api.title}: choose ${what} in the node's settings.`);
  return undefined;
}

/** The class named by config.class, resolved against the program's folder. */
function configClass(api: NodeBuildApi): ClassEntry | undefined {
  const rel = configText(api, 'class', 'a class');
  return rel === undefined ? undefined : loadClass(api, resolveFrom(api.prog.dir, rel));
}

/** The class of the object wired into `port`, or undefined (reported) when it is unwired or not an object. */
function wiredClass(api: NodeBuildApi, port: string, label: string): ClassEntry | undefined {
  const w = api.incoming.get(port);
  if (!w) {
    api.error('unwired-required', `${api.title}: input ${label} needs a wire.`);
    return undefined;
  }
  const t = api.wireTypes.get(port);
  if (!t) return undefined;   // broken source, reported there
  if (t.k !== 'object') {
    api.error('type-mismatch', `${api.title}: input ${label} needs an object, but the wire brings ${withArticle(typeLabel(t))}.`, { wireId: w.id });
    return undefined;
  }
  return loadClass(api, t.class);
}

/** Checks access to a field from the program being compiled. Private fields: only the owner's own methods. */
function fieldOf(api: NodeBuildApi, c: ClassEntry): { name: string; type: DataType } | undefined {
  const name = configText(api, 'field', 'a field');
  if (name === undefined) return undefined;
  const f = c.fields.get(name);
  if (!f) {
    api.error('bad-config', `${api.title}: ${c.name} has no field named "${name}".`);
    return undefined;
  }
  if (f.field.private && !f.owner.methodPaths.has(api.prog.path)) {
    api.error('bad-config', `${name} is private to ${f.owner.name}. Only ${f.owner.name}'s own methods can read or write it.`);
    return undefined;
  }
  return { name, type: f.field.type };
}

// ---- Parent links for cast, filled when the graph is complete ------------------------------

const PARENTS = 'classes:parents';

/** One shared map (class -> parent) for this compile; finished in a deferred task, read at run time. */
function parentsMap(api: NodeBuildApi): Record<string, string | null> {
  let m = api.scratch.get(PARENTS) as Record<string, string | null> | undefined;
  if (!m) {
    api.scratch.set(PARENTS, (m = {}));
    const map = m;
    ensureFinalize(api);
    api.defer(() => {
      for (const c of loadedClasses(api)) map[c.abs] = c.parent?.abs ?? null;
    });
  }
  return m;
}

// ---- Builders ---------------------------------------------------------------------------

export const buildNew: NodeBuilder = (api) => {
  if (!api.knownPorts([])) return failed(api);
  const c = configClass(api);
  if (!c) return failed(api);
  const defaults: Record<string, unknown> = {};
  for (const [name, f] of c.fields) defaults[name] = defaultValue(f.field.type);
  const out: ResolvedPort = { id: 'object', label: c.name, type: objType(c), optional: false };
  return { node: api.node('prim', [], [out], { config: { class: c.abs, defaults } }), ok: true };
};

export const buildGet: NodeBuilder = (api) => {
  if (!api.knownPorts(['object'])) return failed(api);
  const c = wiredClass(api, 'object', 'object');
  const f = c && fieldOf(api, c);
  if (!c || !f) return failed(api);
  const ins: ResolvedPort[] = [{ id: 'object', label: 'object', type: objType(c), optional: false }];
  const outs: ResolvedPort[] = [{ id: 'value', label: f.name, type: f.type, optional: false }];
  return { node: api.node('prim', ins, outs, { config: { field: f.name } }), ok: true };
};

export const buildSet: NodeBuilder = (api) => {
  if (!api.knownPorts(['object', 'value'])) return failed(api);
  const c = wiredClass(api, 'object', 'object');
  const f = c && fieldOf(api, c);
  if (!c || !f) return failed(api);
  // The output keeps the wired class, so a child object stays a child object.
  const t = api.wireTypes.get('object')!;
  const ins: ResolvedPort[] = [{ id: 'object', label: 'object', type: t, optional: false },
    { id: 'value', label: f.name, type: f.type, optional: false }];
  if (!api.incoming.has('value')) {
    api.error('unwired-required', `${api.title}: input ${f.name} needs a wire.`);
    return failed(api);
  }
  if (!api.checkAssign(ins)) return failed(api);
  return { node: api.node('prim', ins, [{ id: 'object', label: 'object', type: t, optional: false }], { config: { field: f.name } }), ok: true };
};

export const buildCast: NodeBuilder = (api) => {
  if (!api.knownPorts(['object', 'errIn'])) return failed(api);
  const target = configClass(api);
  const from = wiredClass(api, 'object', 'object');
  if (!target || !from) return failed(api);
  const ins: ResolvedPort[] = [{ id: 'object', label: 'object', type: api.wireTypes.get('object')!, optional: false },
    { id: 'errIn', label: 'error in', type: ERR, optional: true }];
  if (!api.checkAssign(ins)) return failed(api);
  const outs: ResolvedPort[] = [{ id: 'object', label: target.name, type: objType(target), optional: false },
    { id: 'errOut', label: 'error out', type: ERR, optional: false }];
  return { node: api.node('prim', ins, outs, { config: { class: target.abs, name: target.name, parents: parentsMap(api) } }), ok: true };
};

// ---- obj.call -------------------------------------------------------------------------------

interface DynSite { api: NodeBuildApi; root: ClassEntry; method: string; table: Map<string, ExecProgram | null> }

const SITES = 'classes:sites';
const FINAL = 'classes:final';

export const buildCall: NodeBuilder = (api) => {
  const c = configClass(api);
  const name = configText(api, 'method', 'a method');
  if (!c || name === undefined) return failed(api);
  const found = findMethod(c, name);
  if (!found) {
    api.error('bad-config', `${api.title}: ${c.name} has no method named "${name}".`);
    return failed(api);
  }
  if (found.method.scope === 'private' && !found.owner.methodPaths.has(api.prog.path)) {
    api.error('bad-config', `${name} is private to ${found.owner.name}. Only ${found.owner.name}'s own methods can call it.`);
    return failed(api);
  }
  const target = api.compileProgram(found.path);
  if (target === 'busy') {
    api.error('recursive-subprogram', `${api.title}: ${found.owner.name}.${name} calls itself. A method cannot call itself, directly or through other programs.`);
    return failed(api);
  }
  if (!target) {
    api.error('missing-subprogram', `${api.title}: the method program ${found.path} was not found.`);
    return failed(api);
  }
  let ok = true;
  const ports = (ids: string[], prefix: string, optional: boolean): ResolvedPort[] => ids.flatMap((id, k) => {
    const item = target.items.get(id);
    if (!item) {
      ok = false;
      return [];
    }
    return [{ id: `${prefix}${id}`, label: item.label, type: item.type, optional: optional && k > 0 }];
  });
  const inputs = ports(target.doc.connector.inputs, 'in:', true);
  const outputs = ports(target.doc.connector.outputs, 'out:', false);
  if (!ok || !inputs.length || !outputs.length) {
    api.error('missing-terminal', `${api.title}: the connector of ${found.owner.name}.${name} is incomplete.`);
    return failed(api);
  }
  if (!api.knownPorts(inputs.map((p) => p.id))) return failed(api);
  if (!api.incoming.has(inputs[0].id)) {
    api.error('unwired-required', `${api.title}: input ${inputs[0].label} needs a wire.`);
    return failed(api);
  }
  if (api.unknownSrc || !api.checkAssign(inputs)) return failed(api);
  const title = api.dn.label ?? `${c.name}.${name}`;
  if (!found.method.dynamic) {
    return { node: api.node('sub', inputs, outputs, { title, config: { class: c.abs, method: name }, subPath: target.path }), ok: true };
  }
  const site: DynSite = { api, root: found.owner, method: name, table: new Map() };
  sites(api).push(site);
  ensureFinalize(api);
  const node = api.node('sub', inputs, outputs, { title, config: { class: c.abs, method: name }, subPath: target.path });
  node.invoke = (ins, call, rt) => {
    const obj = ins[0] as { class?: unknown } | undefined;
    const cls = typeof obj?.class === 'string' ? obj.class : '';
    const prog = site.table.get(cls);
    if (!prog) throw new Error(`${title}: the object is a ${cls ? cls.split('/').pop() : 'value with no class'}, which this program does not know, so ${name} cannot run on it.`);
    return callByPosition(prog, node, ins, call, rt);
  };
  return { node, ok: true };
};

function sites(api: NodeBuildApi): DynSite[] {
  let s = api.scratch.get(SITES) as DynSite[] | undefined;
  if (!s) api.scratch.set(SITES, (s = []));
  return s;
}

/** Object classes named by a type (lists and records searched). */
function classesIn(t: DataType, out: Set<string>): void {
  if (t.k === 'object') out.add(t.class);
  else if (t.k === 'array') classesIn(t.of, out);
  else if (t.k === 'record') for (const f of t.fields) classesIn(f.type, out);
}

/**
 * Once the graph is complete: load every class a panel item names (an object can arrive through a control),
 * then fill each dynamic call's table with the nearest override for every known class below its root,
 * compiling override programs as needed, until nothing new turns up.
 */
function ensureFinalize(api: NodeBuildApi): void {
  if (api.scratch.get(FINAL)) return;
  api.scratch.set(FINAL, true);
  api.defer(() => {
    const scanned = new Set<string>();
    for (let changed = true; changed;) {
      changed = false;
      for (const p of [...api.programs()]) {
        if (scanned.has(p.path)) continue;
        scanned.add(p.path);
        const names = new Set<string>();
        for (const item of p.doc.panel.items) classesIn(item.type, names);
        for (const n of names) loadClass(api, n);
        changed = true;
      }
      const all = sites(api);
      for (let i = 0; i < all.length; i++) {
        const site = all[i];
        for (const c of loadedClasses(site.api)) {
          if (site.table.has(c.abs) || !descends(c, site.root)) continue;
          const found = findMethod(c, site.method)!;
          const prog = site.api.compileProgram(found.path);
          if (!prog || prog === 'busy') {
            site.api.error('missing-subprogram', `${site.api.title}: the method program ${found.path} could not be compiled for ${c.name}.`);
            site.table.set(c.abs, null);
            continue;
          }
          site.table.set(c.abs, prog);
          changed = true;
        }
      }
    }
  });
}

// Typedefs: shared type definitions in `.lftype` files. A panel item, constant or node setting refers to one with
// the DataType `{ k: 'ref', path }` (path relative to the referring file's folder, or absolute). The compiler
// resolves references before it checks anything; an edit to a typedef is pushed into every open program as one
// DocStore apply per program.
import { z } from 'zod';
import { coerce, defaultValue, isAssignable, typeEquals, typeRefName, type DataType } from '../types/datatype';
import type { DocStore } from '../store/doc-store';
import { CONTROL_KINDS, canonType, dataTypeSchema, decodeDocValue, encodeDocValue, locateJsonError } from './schema';
import { parentDir, resolvePath } from './paths';
import { FORMAT_VERSIONS, upgradeFile } from './migrate';
import type { ControlKind, Diagram, DiagramNode, EditOp, FramePath, PanelItem, ProgramDoc } from './types';

export interface TypeDefDoc {
  format: 'labflow.type'; version: 1; name: string; type: DataType;
  /** The control placed for this type, and its settings. */
  control: { kind: ControlKind; props: Record<string, unknown> };
}

export const typeDefSchema: z.ZodType<TypeDefDoc> = z.object({
  format: z.literal('labflow.type'),
  version: z.literal(FORMAT_VERSIONS['labflow.type']),
  name: z.string().min(1),
  type: dataTypeSchema,
  control: z.object({ kind: z.enum(CONTROL_KINDS),
    props: z.record(z.string(), z.unknown()).transform((o) => decodeDocValue(o) as Record<string, unknown>) }),
});

export type TypeGetter = (absPath: string) => TypeDefDoc | undefined;

export function newTypeDef(name: string, type: DataType, control: TypeDefDoc['control'] = { kind: kindFor(type), props: {} }): TypeDefDoc {
  return { format: 'labflow.type', version: 1, name, type, control };
}

function kindFor(t: DataType): ControlKind {
  switch (t.k) {
    case 'record': return 'record';
    case 'array': return 'array';
    case 'enum': return 'enum';
    case 'bool': return 'toggle';
    case 'string': return 'text';
    case 'path': return 'path';
    case 'error': return 'errorBox';
    default: return 'numeric';
  }
}

// ---- File format ----------------------------------------------------------------------------------

export function parseTypeDef(text: string): { ok: true; doc: TypeDefDoc } | { ok: false; error: string } {
  const invalid = 'This file is not a valid LabFlow type definition';
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const loc = locateJsonError(text) ?? { pos: 0, reason: (e as Error).message };
    const before = text.slice(0, loc.pos).split('\n');
    return { ok: false, error: `${invalid}: ${loc.reason} (line ${before.length}, column ${before[before.length - 1].length + 1})` };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw as { format?: unknown }).format !== 'labflow.type') {
    return { ok: false, error: 'This file is not a LabFlow type definition.' };
  }
  const up = upgradeFile(raw, 'labflow.type', 'type definition');   // Migrate.ts
  if (!up.ok) return { ok: false, error: up.error };
  const r = typeDefSchema.safeParse(up.doc);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue.path.length ? `${issue.path.map(String).join('.')}: ` : '';
    return { ok: false, error: `${invalid}: ${where}${issue.message}` };
  }
  return { ok: true, doc: r.data };
}

export function serializeTypeDef(doc: TypeDefDoc): string {
  const out = { format: doc.format, version: doc.version, name: doc.name, type: canonType(doc.type),
    control: { kind: doc.control.kind, props: encodeDocValue(doc.control.props) } };
  return `${JSON.stringify(out, null, 2)}\n`;
}

// ---- Paths (no node:path: this runs in the renderer too) ---------------------------------------

export function dirOfPath(p: string | null): string {
  return p ? parentDir(p) : '';
}


// ---- Resolution -----------------------------------------------------------------------------------

export function hasTypeRef(t: DataType): boolean {
  switch (t.k) {
    case 'ref': return true;
    case 'array': case 'queue': case 'notifier': case 'userEvent': return hasTypeRef(t.of);
    case 'record': return t.fields.some((f) => hasTypeRef(f.type));
    default: return false;
  }
}

class ResolveFail extends Error {}

/** Replaces every typedef reference in `t` (and inside the typedefs it names) with the type it stands for. */
export function resolveTypeRefs(t: DataType, dir: string, getType: TypeGetter | undefined): { type: DataType } | { error: string } {
  const stack: string[] = [];
  const walk = (x: DataType, d: string): DataType => {
    switch (x.k) {
      case 'ref': {
        const abs = resolvePath(d, x.path);
        const name = (p: string) => getType?.(p)?.name ?? typeRefName(p);
        const at = stack.indexOf(abs);
        if (at >= 0) {
          const via = stack.slice(at + 1).map(name);
          throw new ResolveFail(`The type ${name(abs)} refers to itself${via.length ? ` through ${via.join(', ')}` : ''}.`);
        }
        const td = getType?.(abs);
        if (!td) throw new ResolveFail(`The type definition ${abs} could not be read.`);
        stack.push(abs);
        const r = walk(td.type, dirOfPath(abs));
        stack.pop();
        return r;
      }
      case 'array': case 'queue': case 'notifier': case 'userEvent':
        return hasTypeRef(x.of) ? { ...x, of: walk(x.of, d) } : x;
      case 'record':
        return hasTypeRef(x) ? { k: 'record', fields: x.fields.map((f) => ({ name: f.name, type: walk(f.type, d) })) } : x;
      default:
        return x;
    }
  };
  try {
    return { type: walk(t, dir) };
  } catch (e) {
    if (e instanceof ResolveFail) return { error: e.message };
    throw e;
  }
}

function isRefObject(v: unknown): v is { k: 'ref'; path: string } {
  return !!v && typeof v === 'object' && (v as { k?: unknown }).k === 'ref' && typeof (v as { path?: unknown }).path === 'string';
}

/** True when a setting holds a typedef reference anywhere inside it. */
function configHasRef(v: unknown, depth = 0): boolean {
  if (depth > 64 || !v || typeof v !== 'object') return false;
  if (isRefObject(v)) return true;
  if (ArrayBuffer.isView(v)) return false;
  if (Array.isArray(v)) return v.some((x) => configHasRef(x, depth + 1));
  return Object.values(v).some((x) => configHasRef(x, depth + 1));
}

function eachNode(d: Diagram, frame: FramePath, cb: (n: DiagramNode, frame: FramePath) => void): void {
  for (const n of d.nodes) {
    cb(n, frame);
    for (const f of n.frames ?? []) eachNode(f.diagram, `${frame ? `${frame}/` : ''}${n.id}/${f.id}`, cb);
  }
}

export interface TypeRefError { frame: FramePath; nodeId?: string; itemId?: string; message: string }

/**
 * The doc with every typedef reference in panel item types and node settings replaced by its type. Returns the
 * same object when there are none. An unreadable or circular reference becomes `void` and is listed in `errors`.
 */
export function resolveDocTypes(doc: ProgramDoc, dir: string, getType: TypeGetter | undefined): { doc: ProgramDoc; errors: TypeRefError[] } {
  let any = doc.panel.items.some((i) => hasTypeRef(i.type));
  if (!any) eachNode(doc.diagram, '', (n) => { any ||= configHasRef(n.config); });
  if (!any) return { doc, errors: [] };
  const errors: TypeRefError[] = [];
  const fix = (v: unknown, where: string, loc: Omit<TypeRefError, 'message'>): unknown => {
    if (isRefObject(v)) {
      const r = resolveTypeRefs(v, dir, getType);
      if ('type' in r) return r.type;
      errors.push({ ...loc, message: `${where} uses the type ${typeRefName(v.path)}: ${r.error[0].toLowerCase()}${r.error.slice(1)}` });
      return { k: 'void' };
    }
    if (!v || typeof v !== 'object' || ArrayBuffer.isView(v) || !configHasRef(v)) return v;
    if (Array.isArray(v)) return v.map((x) => fix(x, where, loc));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x, where, loc)]));
  };
  const out: ProgramDoc = structuredClone(doc);
  for (const item of out.panel.items) {
    if (hasTypeRef(item.type)) item.type = fix(item.type, `Panel item "${item.label}"`, { frame: '', itemId: item.id }) as DataType;
  }
  eachNode(out.diagram, '', (n, frame) => {
    if (!configHasRef(n.config)) return;
    const where = n.kind === 'const' ? 'Constant' : n.label ?? `Node ${n.id}`;
    n.config = fix(n.config, where, { frame, nodeId: n.id }) as Record<string, unknown>;
  });
  return { doc: out, errors };
}

/** Absolute paths of the typedefs a program names directly, sorted. */
export function typedefPathsOf(doc: ProgramDoc, dir: string): string[] {
  const out = new Set<string>();
  const visit = (v: unknown, depth = 0): void => {
    if (depth > 64 || !v || typeof v !== 'object' || ArrayBuffer.isView(v)) return;
    if (isRefObject(v)) {
      out.add(resolvePath(dir, v.path));
      return;
    }
    for (const x of Array.isArray(v) ? v : Object.values(v)) visit(x, depth + 1);
  };
  for (const i of doc.panel.items) visit(i.type);
  eachNode(doc.diagram, '', (n) => visit(n.config));
  return [...out].sort();
}

/**
 * Every typedef reachable from `paths`, loaded with `load`, keyed by absolute path. Main builds the run
 * request's `types` map with this. Unreadable files are left out (the compiler reports them).
 */
export function typedefClosure(paths: string[], load: TypeGetter): Record<string, TypeDefDoc> {
  const out: Record<string, TypeDefDoc> = {};
  const todo = [...paths];
  while (todo.length) {
    const p = todo.pop()!;
    if (p in out) continue;
    const td = load(p);
    if (!td) continue;
    out[p] = td;
    const inner = new Set<string>();
    const visit = (t: DataType): void => {
      if (t.k === 'ref') inner.add(resolvePath(dirOfPath(p), t.path));
      else if (t.k === 'array' || t.k === 'queue' || t.k === 'notifier' || t.k === 'userEvent') visit(t.of);
      else if (t.k === 'record') t.fields.forEach((f) => visit(f.type));
    };
    visit(td.type);
    todo.push(...inner);
  }
  return out;
}

// ---- Values ---------------------------------------------------------------------------------------

/** Fits a value of type `from` to type `to` (both resolved): matching parts are kept, new parts take defaults. */
export function conformValue(value: unknown, from: DataType, to: DataType): unknown {
  if (typeEquals(from, to)) return value;
  if (from.k === 'record' && to.k === 'record') {
    const src = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    const out: Record<string, unknown> = {};
    for (const f of to.fields) {
      const old = from.fields.find((x) => x.name === f.name);
      out[f.name] = old && f.name in src ? conformValue(src[f.name], old.type, f.type) : defaultValue(f.type);
    }
    return out;
  }
  if (from.k === 'array' && to.k === 'array') return Array.isArray(value) ? value.map((v) => conformValue(v, from.of, to.of)) : [];
  if (from.k === 'enum' && to.k === 'enum') {
    const name = from.items[value as number];
    const at = name === undefined ? -1 : to.items.indexOf(name);
    if (at >= 0) return at;
    return typeof value === 'number' && value >= 0 && value < to.items.length ? value : 0;
  }
  if (isAssignable(from, to)) {
    try {
      return coerce(value, from, to);
    } catch {
      return defaultValue(to);
    }
  }
  return defaultValue(to);
}

// ---- Placing and propagating ----------------------------------------------------------------------

const snap = (v: number) => Math.round(v / 8) * 8;

/** A panel item for a typedef, as dropped on the panel. `refPath` is how the program will name the file. */
export function typedefPanelItem(td: TypeDefDoc, refPath: string, role: 'control' | 'indicator', at: { x: number; y: number }, id: string): PanelItem {
  const big = td.type.k === 'record' || td.type.k === 'array';
  return {
    id, kind: td.control.kind, role, label: td.name, showLabel: true, x: snap(at.x), y: snap(at.y),
    w: big ? 200 : 128, h: big ? 120 : 24, type: { k: 'ref', path: refPath }, value: defaultValue(td.type), props: structuredClone(td.control.props),
  };
}

export interface TypedefChange { path: string; before: TypeDefDoc; after: TypeDefDoc }

const same = (a: unknown, b: unknown) => JSON.stringify(a, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v)) === JSON.stringify(b, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));

/**
 * The edits that bring one program up to date with a changed typedef: panel item and constant values are fitted
 * to the new type, controls follow a changed control kind or settings, and Bundle / Unbundle nodes wired to a
 * changed record take its new layout. Wires on removed fields stay in place and show as broken.
 */
export function typedefEdits(doc: ProgramDoc, docPath: string | null, change: TypedefChange, getType?: TypeGetter): EditOp[] {
  const dir = dirOfPath(docPath);
  const getOld: TypeGetter = (p) => (p === change.path ? change.before : getType?.(p));
  const getNew: TypeGetter = (p) => (p === change.path ? change.after : getType?.(p));
  const versions = (t: DataType): { old: DataType; neu: DataType } | null => {
    if (!hasTypeRef(t)) return null;
    const a = resolveTypeRefs(t, dir, getOld);
    const b = resolveTypeRefs(t, dir, getNew);
    if (!('type' in a) || !('type' in b) || typeEquals(a.type, b.type)) return null;
    return { old: a.type, neu: b.type };
  };
  const ops: EditOp[] = [];
  const tracer = new Tracer(doc);

  for (const item of doc.panel.items) {
    const v = versions(item.type);
    if (!v && !(item.type.k === 'ref' && resolvePath(dir, item.type.path) === change.path)) continue;
    const patch: Partial<Omit<PanelItem, 'id'>> = {};
    if (v) {
      const value = conformValue(item.value, v.old, v.neu);
      if (!same(value, item.value)) patch.value = value;
    }
    if (item.type.k === 'ref' && resolvePath(dir, item.type.path) === change.path) {
      const { before, after } = change;
      if (before.control.kind !== after.control.kind && item.kind === before.control.kind) patch.kind = after.control.kind;
      const keys = new Set([...Object.keys(before.control.props), ...Object.keys(after.control.props)]);
      const changed = [...keys].filter((k) => !same(before.control.props[k], after.control.props[k]));
      if (changed.length) {
        const props = { ...item.props };
        for (const k of changed) {
          if (k in after.control.props) props[k] = structuredClone(after.control.props[k]);
          else delete props[k];
        }
        patch.props = props;
      }
    }
    if (Object.keys(patch).length) ops.push({ op: 'updatePanelItem', id: item.id, patch });
    if (v && v.old.k === 'record' && v.neu.k === 'record') tracer.fromItem(item.id, item.role, v.neu);
  }

  eachNode(doc.diagram, '', (n, frame) => {
    if (n.kind !== 'const') return;
    const t = n.config['type'] as DataType | undefined;
    const v = t && versions(t);
    if (!v) return;
    const value = conformValue(n.config['value'], v.old, v.neu);
    if (!same(value, n.config['value'])) ops.push({ op: 'setNodeConfig', frame, id: n.id, config: { value } });
    if (v.neu.k === 'record' && v.old.k === 'record') tracer.forward(frame, n.id, 'value', v.neu);
  });

  return [...ops, ...tracer.ops()];
}

/** Follows record wires from typedef sources (forward) and to typedef sinks (backward) through structure borders. */
class Tracer {
  private diagrams = new Map<FramePath, Diagram>();
  private parents = new Map<FramePath, { frame: FramePath; node: string }>();
  private seen = new Set<string>();
  private marks = new Map<string, { frame: FramePath; node: DiagramNode; rec: Extract<DataType, { k: 'record' }> }>();

  constructor(private doc: ProgramDoc) {
    const walk = (d: Diagram, frame: FramePath) => {
      this.diagrams.set(frame, d);
      for (const n of d.nodes) {
        for (const f of n.frames ?? []) {
          const child = `${frame ? `${frame}/` : ''}${n.id}/${f.id}`;
          this.parents.set(child, { frame, node: n.id });
          walk(f.diagram, child);
        }
      }
    };
    walk(doc.diagram, '');
  }

  fromItem(itemId: string, role: 'control' | 'indicator', rec: DataType): void {
    for (const [frame, d] of this.diagrams) {
      for (const n of d.nodes) {
        if (n.kind !== 'terminal' || n.config['item'] !== itemId) continue;
        if (role === 'control') this.forward(frame, n.id, 'value', rec);
        else this.backward(frame, n.id, 'value', rec);
      }
    }
  }

  forward(frame: FramePath, node: string, port: string, rec: DataType): void {
    const key = `f\0${frame}\0${node}\0${port}`;
    if (this.seen.has(key) || rec.k !== 'record') return;
    this.seen.add(key);
    const d = this.diagrams.get(frame)!;
    for (const w of d.wires) {
      if (w.from.node !== node || w.from.port !== port) continue;
      if (w.to.node === '@out') {
        const p = this.parents.get(frame);
        if (p) this.forward(p.frame, p.node, w.to.port, rec);
        continue;
      }
      const n = d.nodes.find((x) => x.id === w.to.node);
      if (!n) continue;
      if (n.kind === 'rec.unbundle' && w.to.port === 'rec') this.mark(frame, n, rec);
      else if (n.frames && this.crosses(n, w.to.port)) {
        for (const f of n.frames) this.forward(`${frame ? `${frame}/` : ''}${n.id}/${f.id}`, '@in', w.to.port, rec);
      }
    }
  }

  backward(frame: FramePath, node: string, port: string, rec: DataType): void {
    const key = `b\0${frame}\0${node}\0${port}`;
    if (this.seen.has(key) || rec.k !== 'record') return;
    this.seen.add(key);
    const d = this.diagrams.get(frame)!;
    for (const w of d.wires) {
      if (w.to.node !== node || w.to.port !== port) continue;
      if (w.from.node === '@in') {
        const p = this.parents.get(frame);
        if (p) this.backward(p.frame, p.node, w.from.port, rec);
        continue;
      }
      const n = d.nodes.find((x) => x.id === w.from.node);
      if (!n) continue;
      if (n.kind === 'rec.bundle' && w.from.port === 'rec') this.mark(frame, n, rec);
      else if (n.frames && this.crosses(n, w.from.port)) {
        for (const f of n.frames) this.backward(`${frame ? `${frame}/` : ''}${n.id}/${f.id}`, '@out', w.from.port, rec);
      }
    }
  }

  /** Tunnels and shift registers carry the record unchanged; loop index tunnels do not (they carry elements). */
  private crosses(n: DiagramNode, port: string): boolean {
    if (port.startsWith('sr:')) return true;
    if (!port.startsWith('tun:')) return false;
    const t = (n.config['tunnels'] as { id: string; mode?: string }[] | undefined)?.find((x) => x.id === port.slice(4));
    return !((t?.mode === 'index' || t?.mode === 'conditional') && (n.kind === 'loop.for' || n.kind === 'loop.while' || n.kind === 'loop.timed'));
  }

  private mark(frame: FramePath, node: DiagramNode, rec: DataType): void {
    if (rec.k === 'record') this.marks.set(`${frame}\0${node.id}`, { frame, node, rec });
  }

  ops(): EditOp[] {
    const out: EditOp[] = [];
    for (const { frame, node, rec } of this.marks.values()) {
      const fields = structuredClone(rec.fields);
      if (node.kind === 'rec.unbundle') {
        const names = ((node.config['names'] as string[] | undefined) ?? []).filter((n) => fields.some((f) => f.name === n));
        if (!same(names, node.config['names']) || !same(fields, node.config['fields'])) {
          out.push({ op: 'setNodeConfig', frame, id: node.id, config: { names, fields } });
        }
      } else if (!same(fields, node.config['fields'])) {
        out.push({ op: 'setNodeConfig', frame, id: node.id, config: { fields } });
      }
    }
    return out;
  }
}

export interface PropagateResult { updated: string[]; skipped: { docId: string; reason: string }[] }

/**
 * Pushes a typedef edit into every program open in the store: one apply (one undo step) per program that uses it.
 * Programs that are running (locked) are skipped and listed with the reason.
 */
export function propagateTypedef(store: DocStore, change: TypedefChange,
  opts: { getType?: TypeGetter } = {}): PropagateResult {
  const result: PropagateResult = { updated: [], skipped: [] };
  for (const docId of store.ids()) {
    const ops = typedefEdits(store.get(docId), store.pathOf(docId), change, opts.getType);
    if (!ops.length) continue;
    try {
      store.apply(docId, ops, { label: `Update type ${change.after.name}`, source: 'user' });
      result.updated.push(docId);
    } catch (e) {
      result.skipped.push({ docId, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}

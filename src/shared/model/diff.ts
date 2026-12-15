// Program diff. Items are matched by id, so a rename or a move is a change and not an add plus a remove.
import type { Diagram, DiagramNode, FramePath, PanelItem, ProgramDoc, Wire } from './types';

export interface KeyChange { path: string; before: unknown; after: unknown }
export interface Entry<T> { frame: FramePath; id: string; value: T }
export interface ChangedEntry { frame: FramePath; id: string; changes: KeyChange[] }
export interface DiffSet<T> { added: Entry<T>[]; removed: Entry<T>[]; changed: ChangedEntry[] }
export type DiagramNote = Diagram['notes'][number];

export interface ProgramDiff {
  nodes: DiffSet<DiagramNode>;
  wires: DiffSet<Wire>;
  notes: DiffSet<DiagramNote>;
  panelItems: DiffSet<PanelItem>;
  connector: KeyChange[];
  meta: KeyChange[];
  isEmpty: boolean;
}

/** Moves smaller than this on both axes are not changes. */
export const MOVE_THRESHOLD = 8;

import { deepEqual } from '../types/equal';

export { deepEqual };

/** Every diagram in the program with its frame path: '' for the top, 'n5/f1' for a frame, nesting with '/'. */
export function flattenDiagrams(doc: ProgramDoc): { frame: FramePath; diagram: Diagram }[] {
  const out: { frame: FramePath; diagram: Diagram }[] = [];
  const walk = (d: Diagram, frame: FramePath): void => {
    out.push({ frame, diagram: d });
    for (const n of d.nodes) for (const f of n.frames ?? []) walk(f.diagram, frame ? `${frame}/${n.id}/${f.id}` : `${n.id}/${f.id}`);
  };
  walk(doc.diagram, '');
  return out;
}

const key = (frame: FramePath, id: string): string => `${frame}\u0000${id}`;

function indexBy<T extends { id: string }>(rows: { frame: FramePath; list: T[] }[]): Map<string, Entry<T>> {
  const m = new Map<string, Entry<T>>();
  for (const r of rows) for (const v of r.list) m.set(key(r.frame, v.id), { frame: r.frame, id: v.id, value: v });
  return m;
}

function diffSet<T extends { id: string }>(
  a: Map<string, Entry<T>>, b: Map<string, Entry<T>>, compare: (x: T, y: T) => KeyChange[],
): DiffSet<T> {
  const out: DiffSet<T> = { added: [], removed: [], changed: [] };
  for (const [k, e] of a) {
    const other = b.get(k);
    if (!other) { out.removed.push(e); continue; }
    const changes = compare(e.value, other.value);
    if (changes.length) out.changed.push({ frame: e.frame, id: e.id, changes });
  }
  for (const [k, e] of b) if (!a.has(k)) out.added.push(e);
  return out;
}

function put(out: KeyChange[], path: string, before: unknown, after: unknown): void {
  if (!deepEqual(before, after)) out.push({ path, before, after });
}

function putMap(out: KeyChange[], prefix: string, before: Record<string, unknown>, after: Record<string, unknown>): void {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  for (const k of keys) put(out, `${prefix}.${k}`, before[k], after[k]);
}

function putMove(out: KeyChange[], a: { x: number; y: number }, b: { x: number; y: number }): void {
  if (Math.abs(a.x - b.x) < MOVE_THRESHOLD && Math.abs(a.y - b.y) < MOVE_THRESHOLD) return;
  put(out, 'x', a.x, b.x);
  put(out, 'y', a.y, b.y);
}

function compareNode(a: DiagramNode, b: DiagramNode): KeyChange[] {
  const out: KeyChange[] = [];
  put(out, 'kind', a.kind, b.kind);
  put(out, 'label', a.label, b.label);
  put(out, 'w', a.w, b.w);
  put(out, 'h', a.h, b.h);
  putMove(out, a, b);
  putMap(out, 'config', a.config, b.config);
  const fa = new Map((a.frames ?? []).map((f) => [f.id, f]));
  const fb = new Map((b.frames ?? []).map((f) => [f.id, f]));
  for (const id of [...new Set([...fa.keys(), ...fb.keys()])].sort()) {
    const x = fa.get(id);
    const y = fb.get(id);
    if (!x || !y) { put(out, `frames.${id}`, x ? 'frame' : undefined, y ? 'frame' : undefined); continue; }
    put(out, `frames.${id}.match`, x.match, y.match);
    put(out, `frames.${id}.isDefault`, x.isDefault, y.isDefault);
    put(out, `frames.${id}.events`, x.events, y.events);
    put(out, `frames.${id}.isTimeout`, x.isTimeout, y.isTimeout);
    putMap(out, `frames.${id}.config`, x.config ?? {}, y.config ?? {});
  }
  const orderA = (a.frames ?? []).map((f) => f.id).filter((id) => fb.has(id));
  const orderB = (b.frames ?? []).map((f) => f.id).filter((id) => fa.has(id));
  put(out, 'frames.order', orderA, orderB);
  return out;
}

function compareWire(a: Wire, b: Wire): KeyChange[] {
  const out: KeyChange[] = [];
  put(out, 'from', a.from, b.from);
  put(out, 'to', a.to, b.to);
  return out;
}

function compareNote(a: DiagramNote, b: DiagramNote): KeyChange[] {
  const out: KeyChange[] = [];
  put(out, 'text', a.text, b.text);
  putMove(out, a, b);
  return out;
}

function compareItem(a: PanelItem, b: PanelItem): KeyChange[] {
  const out: KeyChange[] = [];
  for (const f of ['kind', 'role', 'label', 'showLabel', 'w', 'h', 'type', 'value'] as const) put(out, f, a[f], b[f]);
  putMove(out, a, b);
  putMap(out, 'props', a.props, b.props);
  return out;
}

export function diffPrograms(a: ProgramDoc, b: ProgramDoc): ProgramDiff {
  const da = flattenDiagrams(a);
  const db = flattenDiagrams(b);
  const nodes = diffSet(indexBy(da.map((d) => ({ frame: d.frame, list: d.diagram.nodes }))), indexBy(db.map((d) => ({ frame: d.frame, list: d.diagram.nodes }))), compareNode);
  const wires = diffSet(indexBy(da.map((d) => ({ frame: d.frame, list: d.diagram.wires }))), indexBy(db.map((d) => ({ frame: d.frame, list: d.diagram.wires }))), compareWire);
  const notes = diffSet(indexBy(da.map((d) => ({ frame: d.frame, list: d.diagram.notes }))), indexBy(db.map((d) => ({ frame: d.frame, list: d.diagram.notes }))), compareNote);
  const panelItems = diffSet(indexBy([{ frame: '', list: a.panel.items }]), indexBy([{ frame: '', list: b.panel.items }]), compareItem);
  const connector: KeyChange[] = [];
  put(connector, 'connector.inputs', a.connector.inputs, b.connector.inputs);
  put(connector, 'connector.outputs', a.connector.outputs, b.connector.outputs);
  const meta: KeyChange[] = [];
  put(meta, 'name', a.name, b.name);
  put(meta, 'description', a.description, b.description);
  put(meta, 'icon.text', a.icon.text, b.icon.text);
  put(meta, 'icon.glyph', a.icon.glyph, b.icon.glyph);
  put(meta, 'panel.width', a.panel.width, b.panel.width);
  put(meta, 'panel.height', a.panel.height, b.panel.height);
  put(meta, 'panel.resize', a.panel.resize ?? 'none', b.panel.resize ?? 'none');
  put(meta, 'generic', a.generic ?? false, b.generic ?? false);
  put(meta, 'reentrancy', a.reentrancy, b.reentrancy);
  const sets = [nodes, wires, notes, panelItems];
  const isEmpty = sets.every((s) => !s.added.length && !s.removed.length && !s.changed.length) && !connector.length && !meta.length;
  return { nodes, wires, notes, panelItems, connector, meta, isEmpty };
}

export type ChangeKind = 'node' | 'wire' | 'note' | 'panel' | 'connector' | 'meta';
export interface ChangeRow {
  key: string;
  kind: ChangeKind;
  change: 'added' | 'removed' | 'changed';
  frame: FramePath;
  /** The node, wire, note or panel item id; the setting path for connector and meta rows. */
  id: string;
  text: string;
}

const show = (v: unknown): string => (v === undefined ? 'none' : typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v));

/** One plain-language row per change, in a stable order. The Compare window lists these and selects by `kind` and `id`. */
export function describeDiff(d: ProgramDiff): ChangeRow[] {
  const rows: ChangeRow[] = [];
  const nameOf = (kind: ChangeKind, id: string, value?: unknown): string => {
    const v = value as { label?: string; kind?: string; text?: string } | undefined;
    if (kind === 'node') return v?.label ? `${v.label} (${id})` : v?.kind ? `${v.kind} ${id}` : id;
    if (kind === 'panel') return v?.label ? `${v.label} (${id})` : id;
    return id;
  };
  const noun: Record<ChangeKind, string> = { node: 'Node', wire: 'Wire', note: 'Note', panel: 'Panel item', connector: 'Connector', meta: 'Setting' };
  const addSet = <T,>(kind: ChangeKind, set: DiffSet<T>): void => {
    for (const e of set.added) rows.push({ key: `${kind}:add:${e.frame}:${e.id}`, kind, change: 'added', frame: e.frame, id: e.id, text: `${noun[kind]} added: ${nameOf(kind, e.id, e.value)}` });
    for (const e of set.removed) rows.push({ key: `${kind}:rem:${e.frame}:${e.id}`, kind, change: 'removed', frame: e.frame, id: e.id, text: `${noun[kind]} removed: ${nameOf(kind, e.id, e.value)}` });
    for (const e of set.changed) {
      for (const c of e.changes) {
        rows.push({ key: `${kind}:chg:${e.frame}:${e.id}:${c.path}`, kind, change: 'changed', frame: e.frame, id: e.id,
          text: `${noun[kind]} ${e.id}: ${c.path} ${show(c.before)} to ${show(c.after)}` });
      }
    }
  };
  addSet('node', d.nodes);
  addSet('wire', d.wires);
  addSet('note', d.notes);
  addSet('panel', d.panelItems);
  for (const c of d.connector) rows.push({ key: `connector:${c.path}`, kind: 'connector', change: 'changed', frame: '', id: c.path, text: `${c.path} ${show(c.before)} to ${show(c.after)}` });
  for (const c of d.meta) rows.push({ key: `meta:${c.path}`, kind: 'meta', change: 'changed', frame: '', id: c.path, text: `${c.path} ${show(c.before)} to ${show(c.after)}` });
  return rows;
}

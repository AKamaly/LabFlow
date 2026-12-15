// Three-way merge of programs. Items are matched by id; each field is merged on its own.
// A field changed on one side only takes that change. The same field changed differently on both sides
// is a conflict: the merged program keeps `ours` and the conflict is listed.
import { deepEqual } from './diff';
import type { Diagram, DiagramNode, Frame, PanelItem, ProgramDoc, Wire } from './types';
import { FRAME_IN, FRAME_OUT } from './types';

export interface MergeConflict { path: string; ours: unknown; theirs: unknown }
export interface MergeResult { doc: ProgramDoc; conflicts: MergeConflict[] }

class Ctx {
  conflicts: MergeConflict[] = [];
  conflict(path: string, ours: unknown, theirs: unknown): void { this.conflicts.push({ path, ours, theirs }); }
}

/** One value: take the side that changed, or `ours` with a conflict when both changed it differently. */
function leaf<T>(c: Ctx, path: string, b: T, o: T, t: T): T {
  if (deepEqual(o, t)) return o;
  if (deepEqual(b, o)) return t;
  if (deepEqual(b, t)) return o;
  c.conflict(path, o, t);
  return o;
}

/** Merges an object of independent keys (a config or props map). An undefined result removes the key. */
function mergeMap(c: Ctx, path: string, b: Record<string, unknown>, o: Record<string, unknown>, t: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const keys = [...Object.keys(o), ...Object.keys(t).filter((k) => !(k in o)), ...Object.keys(b).filter((k) => !(k in o) && !(k in t))];
  for (const k of keys) {
    const v = leaf(c, `${path}.${k}`, b[k], o[k], t[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Merges a list of items with ids. Order follows `ours`, then items only `theirs` added. */
function mergeKeyed<T extends { id: string }>(
  c: Ctx, path: string, b: T[], o: T[], t: T[], mergeItem: (path: string, b: T, o: T, t: T) => T,
): T[] {
  const bm = new Map(b.map((x) => [x.id, x]));
  const om = new Map(o.map((x) => [x.id, x]));
  const tm = new Map(t.map((x) => [x.id, x]));
  const ids = [...om.keys(), ...t.map((x) => x.id).filter((id) => !om.has(id))];
  const out: T[] = [];
  for (const id of ids) {
    const bi = bm.get(id);
    const oi = om.get(id);
    const ti = tm.get(id);
    const here = `${path}.${id}`;
    if (oi && ti) {
      if (bi) out.push(mergeItem(here, bi, oi, ti));
      else if (deepEqual(oi, ti)) out.push(oi);
      else { c.conflict(here, oi, ti); out.push(oi); }
    } else if (oi && !ti) {
      if (!bi) out.push(oi);                                   // ours added it
      else if (deepEqual(bi, oi)) continue;                    // theirs removed it, ours left it alone
      else { c.conflict(here, oi, undefined); out.push(oi); }  // ours changed what theirs removed
    } else if (!oi && ti) {
      if (!bi) out.push(ti);                                   // theirs added it
      else if (!deepEqual(bi, ti)) c.conflict(here, undefined, ti);   // ours removed what theirs changed
    }
  }
  return out;
}

function opt<T extends object, K extends string>(o: T, key: K, v: unknown): void {
  if (v !== undefined) (o as Record<string, unknown>)[key] = v;
}

function mergeNode(c: Ctx, path: string, b: DiagramNode, o: DiagramNode, t: DiagramNode): DiagramNode {
  const out: DiagramNode = {
    id: o.id,
    kind: leaf(c, `${path}.kind`, b.kind, o.kind, t.kind),
    x: leaf(c, `${path}.x`, b.x, o.x, t.x),
    y: leaf(c, `${path}.y`, b.y, o.y, t.y),
    config: mergeMap(c, `${path}.config`, b.config, o.config, t.config),
  };
  opt(out, 'w', leaf(c, `${path}.w`, b.w, o.w, t.w));
  opt(out, 'h', leaf(c, `${path}.h`, b.h, o.h, t.h));
  opt(out, 'label', leaf(c, `${path}.label`, b.label, o.label, t.label));
  if (b.frames || o.frames || t.frames) {
    const frames = mergeKeyed<Frame>(c, `${path}.frames`, b.frames ?? [], o.frames ?? [], t.frames ?? [], (p, fb, fo, ft) => {
      const f: Frame = { id: fo.id, diagram: mergeDiagram(c, `${p}`, fb.diagram, fo.diagram, ft.diagram) };
      opt(f, 'match', leaf(c, `${p}.match`, fb.match, fo.match, ft.match));
      opt(f, 'isDefault', leaf(c, `${p}.isDefault`, fb.isDefault, fo.isDefault, ft.isDefault));
      opt(f, 'events', leaf(c, `${p}.events`, fb.events, fo.events, ft.events));
      opt(f, 'isTimeout', leaf(c, `${p}.isTimeout`, fb.isTimeout, fo.isTimeout, ft.isTimeout));
      if (fb.config || fo.config || ft.config) f.config = mergeMap(c, `${p}.config`, fb.config ?? {}, fo.config ?? {}, ft.config ?? {});
      return f;
    });
    if (frames.length || o.frames) out.frames = frames;
  }
  return out;
}

function mergeWire(c: Ctx, path: string, b: Wire, o: Wire, t: Wire): Wire {
  return { id: o.id, from: leaf(c, `${path}.from`, b.from, o.from, t.from), to: leaf(c, `${path}.to`, b.to, o.to, t.to) };
}

function mergeDiagram(c: Ctx, path: string, b: Diagram, o: Diagram, t: Diagram): Diagram {
  return {
    nodes: mergeKeyed(c, `${path}.nodes`, b.nodes, o.nodes, t.nodes, (p, x, y, z) => mergeNode(c, p, x, y, z)),
    wires: mergeKeyed(c, `${path}.wires`, b.wires, o.wires, t.wires, (p, x, y, z) => mergeWire(c, p, x, y, z)),
    notes: mergeKeyed(c, `${path}.notes`, b.notes, o.notes, t.notes, (p, x, y, z) => ({
      id: y.id, x: leaf(c, `${p}.x`, x.x, y.x, z.x), y: leaf(c, `${p}.y`, x.y, y.y, z.y), text: leaf(c, `${p}.text`, x.text, y.text, z.text),
    })),
  };
}

function mergeItem(c: Ctx, path: string, b: PanelItem, o: PanelItem, t: PanelItem): PanelItem {
  return {
    id: o.id,
    kind: leaf(c, `${path}.kind`, b.kind, o.kind, t.kind),
    role: leaf(c, `${path}.role`, b.role, o.role, t.role),
    label: leaf(c, `${path}.label`, b.label, o.label, t.label),
    showLabel: leaf(c, `${path}.showLabel`, b.showLabel, o.showLabel, t.showLabel),
    x: leaf(c, `${path}.x`, b.x, o.x, t.x),
    y: leaf(c, `${path}.y`, b.y, o.y, t.y),
    w: leaf(c, `${path}.w`, b.w, o.w, t.w),
    h: leaf(c, `${path}.h`, b.h, o.h, t.h),
    type: leaf(c, `${path}.type`, b.type, o.type, t.type),
    value: leaf(c, `${path}.value`, b.value, o.value, t.value),
    props: mergeMap(c, `${path}.props`, b.props, o.props, t.props),
  };
}

/** After a merge, one side can point at something the other side deleted. Drop those references and list them. */
function repairReferences(c: Ctx, doc: ProgramDoc, ours: ProgramDoc): void {
  const items = new Set(doc.panel.items.map((i) => i.id));
  for (const side of ['inputs', 'outputs'] as const) {
    const kept = doc.connector[side].filter((id) => items.has(id));
    if (kept.length !== doc.connector[side].length) {
      c.conflict(`connector.${side}`, ours.connector[side], kept);
      doc.connector[side] = kept;
    }
  }
  const fix = (d: Diagram, path: string, inFrame: boolean): void => {
    const dropped = d.nodes.filter((n) => n.kind === 'terminal' && !items.has(String(n.config['item'])));
    if (dropped.length) {
      for (const n of dropped) c.conflict(`${path}.nodes.${n.id}`, undefined, n);
      d.nodes = d.nodes.filter((n) => !dropped.includes(n));
    }
    const ids = new Set(d.nodes.map((n) => n.id));
    const okFrom = (id: string): boolean => ids.has(id) || (inFrame && id === FRAME_IN);
    const okTo = (id: string): boolean => ids.has(id) || (inFrame && id === FRAME_OUT);
    const bad = d.wires.filter((w) => !okFrom(w.from.node) || !okTo(w.to.node));
    for (const w of bad) c.conflict(`${path}.wires.${w.id}`, w, undefined);
    if (bad.length) d.wires = d.wires.filter((w) => !bad.includes(w));
    for (const n of d.nodes) for (const f of n.frames ?? []) fix(f.diagram, `${path}.${n.id}/${f.id}`, true);
  };
  fix(doc.diagram, 'diagram', false);
}

export function mergePrograms(base: ProgramDoc, ours: ProgramDoc, theirs: ProgramDoc): MergeResult {
  const c = new Ctx();
  const doc: ProgramDoc = {
    format: 'labflow.program',
    version: 1,
    id: ours.id,
    name: leaf(c, 'name', base.name, ours.name, theirs.name),
    description: leaf(c, 'description', base.description, ours.description, theirs.description),
    panel: {
      width: leaf(c, 'panel.width', base.panel.width, ours.panel.width, theirs.panel.width),
      height: leaf(c, 'panel.height', base.panel.height, ours.panel.height, theirs.panel.height),
      items: mergeKeyed(c, 'panel.items', base.panel.items, ours.panel.items, theirs.panel.items, (p, b, o, t) => mergeItem(c, p, b, o, t)),
    },
    diagram: mergeDiagram(c, 'diagram', base.diagram, ours.diagram, theirs.diagram),
    connector: {
      inputs: leaf(c, 'connector.inputs', base.connector.inputs, ours.connector.inputs, theirs.connector.inputs),
      outputs: leaf(c, 'connector.outputs', base.connector.outputs, ours.connector.outputs, theirs.connector.outputs),
    },
    icon: {
      text: leaf(c, 'icon.text', base.icon.text, ours.icon.text, theirs.icon.text),
      glyph: leaf(c, 'icon.glyph', base.icon.glyph, ours.icon.glyph, theirs.icon.glyph),
    },
  };
  opt(doc, 'generic', leaf(c, 'generic', base.generic, ours.generic, theirs.generic));
  opt(doc.panel, 'resize', leaf(c, 'panel.resize', base.panel.resize, ours.panel.resize, theirs.panel.resize));
  opt(doc, 'reentrancy', leaf(c, 'reentrancy', base.reentrancy, ours.reentrancy, theirs.reentrancy));
  repairReferences(c, doc, ours);
  return { doc, conflicts: c.conflicts };
}

// Create Subprogram from Selection: moves selected nodes of one frame into a new child program and puts one
// `sub` node in their place, wired the same way.
import { defaultValue, type DataType } from '../types/datatype';
import { OpError, resolveFrame } from './apply';
import { newProgram } from './schema';
import type { ControlKind, Diagram, DiagramNode, FramePath, PanelItem, PortRef, ProgramDoc, Wire } from './types';

/** Port types and labels, usually from the engine's describePorts (src/engine/compile.ts). */
export type PortTyper = (frame: FramePath, ref: PortRef, dir: 'in' | 'out') => { type: DataType; label: string } | undefined;

const GRID = 8;
const ITEM_W = 112;
const ITEM_H = 24;

function controlKind(t: DataType): ControlKind {
  switch (t.k) {
    case 'bool': return 'toggle';
    case 'string': return 'text';
    case 'path': return 'path';
    case 'array': return 'array';
    case 'enum': return 'enum';
    case 'record': return 'record';
    case 'error': return 'errorBox';
    case 'waveform': return 'graph';
    case 'session': return 'resource';
    default: return 'numeric';
  }
}

function indicatorKind(t: DataType): ControlKind {
  switch (t.k) {
    case 'bool': return 'led';
    case 'session': return 'text';
    default: return controlKind(t);
  }
}

/**
 * - Wires crossing the selection border become connector items: one control per distinct outside source port,
 *   one indicator per distinct inside source port. Each item is labelled after its source port.
 * - The selection is replaced by one `sub` node (config.path = childRelPath) wired in the same places.
 * - `typeOf` gives port types and labels; without it, terminals and constants are typed from the doc and
 *   everything else is taken as a number.
 */
const STRUCTURE_NAMES: Record<string, string> = {
  'loop.for': 'For Loop', 'loop.while': 'While Loop', 'loop.timed': 'Timed Loop', case: 'Case', sequence: 'Sequence',
  event: 'Event Structure', inplace: 'In Place Element', 'disable.cond': 'Conditional Disable', 'disable.always': 'Diagram Disable',
};

/** Why structure `n` cannot leave its panel: a terminal or a panel event somewhere in its frames, or null. */
function panelUseInside(n: DiagramNode, doc: ProgramDoc): string | null {
  const name = (x: DiagramNode) => `${x.label ?? STRUCTURE_NAMES[x.kind] ?? x.kind} (${x.id})`;
  const label = (itemId: unknown) => doc.panel.items.find((i) => i.id === itemId)?.label ?? String(itemId);
  for (const f of n.frames ?? []) {
    const ev = f.events?.find((e) => e.source !== 'panel' && e.type !== 'user');
    if (ev) return `${name(n)} handles events of "${label(ev.source)}".`;
    for (const inner of f.diagram.nodes) {
      if (inner.kind === 'terminal') return `${name(n)} holds the terminal of "${label(inner.config['item'])}".`;
      const deeper = panelUseInside(inner, doc);
      if (deeper) return deeper;
    }
  }
  return null;
}

export function createSubprogramFromSelection(doc: ProgramDoc, frame: FramePath, ids: string[], name: string,
  childRelPath: string, typeOf?: PortTyper): { parent: ProgramDoc; child: ProgramDoc } {
  const parent = structuredClone(doc);
  const d: Diagram = resolveFrame(parent.diagram, frame);
  const sel = new Set(ids);
  const picked = d.nodes.filter((n) => sel.has(n.id));
  if (picked.length === 0) throw new OpError('Select at least one node to make a subprogram.');
  if (picked.length !== sel.size) {
    const missing = ids.filter((id) => !d.nodes.some((n) => n.id === id));
    throw new OpError(`These nodes are not in this frame: ${missing.join(', ')}.`);
  }
  if (picked.some((n) => n.kind === 'terminal')) {
    throw new OpError('Panel terminals cannot move into a subprogram. Leave them out of the selection.');
  }
  // I7: a selected structure must not carry a terminal (or a panel event) in its frames: the child has no panel
  // item for it, so it would not compile or reopen, and the parent would lose the terminal.
  for (const n of picked) {
    const why = panelUseInside(n, doc);
    if (why) throw new OpError(`Panel terminals cannot move into a subprogram. ${why} `
      + 'Move it out of the structure, or leave the structure out of the selection.');
  }

  const inside = d.wires.filter((w) => sel.has(w.from.node) && sel.has(w.to.node));
  const inbound = d.wires.filter((w) => !sel.has(w.from.node) && sel.has(w.to.node));
  const outbound = d.wires.filter((w) => sel.has(w.from.node) && !sel.has(w.to.node));

  const fallback = (ref: PortRef): { type: DataType; label: string } => {
    const n = d.nodes.find((x) => x.id === ref.node);
    if (n?.kind === 'terminal') {
      const item = doc.panel.items.find((i) => i.id === n.config['item']);
      if (item) return { type: item.type, label: item.label };
    }
    if (n?.kind === 'const' && n.config['type']) return { type: n.config['type'] as DataType, label: n.label ?? 'value' };
    return { type: { k: 'f64' }, label: ref.port.replace(/^(tun|sr|in|out):/, '') };
  };
  const info = (ref: PortRef) => typeOf?.(frame, ref, 'out') ?? fallback(ref);

  const group = (wires: Wire[]) => {
    const m = new Map<string, Wire[]>();
    for (const w of wires) {
      const key = `${w.from.node}\0${w.from.port}`;
      m.set(key, [...(m.get(key) ?? []), w]);
    }
    return [...m.values()];
  };
  const inGroups = group(inbound);
  const outGroups = group(outbound);

  // ---- The child ------------------------------------------------------------------
  const child = newProgram(name);
  child.icon = { text: name.slice(0, 8), glyph: 'none' };
  const used = new Set(picked.map((n) => n.id));
  const fresh = (prefix: string) => {
    let i = 1;
    while (used.has(`${prefix}${i}`)) i++;
    used.add(`${prefix}${i}`);
    return `${prefix}${i}`;
  };
  const labels = new Set<string>();
  const uniqueLabel = (l: string) => {
    let out = l || 'value';
    for (let i = 2; labels.has(out); i++) out = `${l} ${i}`;
    labels.add(out);
    return out;
  };

  const minX = Math.min(...picked.map((n) => n.x));
  const minY = Math.min(...picked.map((n) => n.y));
  const maxX = Math.max(...picked.map((n) => n.x + (n.w ?? 80)));
  const dx = 160 - minX;
  const dy = 40 - minY;
  const nodes: DiagramNode[] = picked.map((n) => ({ ...structuredClone(n), x: n.x + dx, y: n.y + dy }));
  const wires: Wire[] = inside.map((w) => structuredClone(w));
  let wireSeq = 0;
  const childWire = (from: PortRef, to: PortRef): Wire => {
    let id: string;
    do id = `w${++wireSeq}`; while (wires.some((w) => w.id === id));
    const w = { id, from, to };
    wires.push(w);
    return w;
  };
  const items: PanelItem[] = [];
  const makeItem = (role: 'control' | 'indicator', t: DataType, label: string, row: number): PanelItem => {
    const id = fresh(role === 'control' ? 'in' : 'out');
    const item: PanelItem = {
      id, kind: role === 'control' ? controlKind(t) : indicatorKind(t), role, label: uniqueLabel(label), showLabel: true,
      x: role === 'control' ? 2 * GRID : 2 * GRID + ITEM_W + 4 * GRID, y: 2 * GRID + row * 6 * GRID, w: ITEM_W, h: ITEM_H,
      type: structuredClone(t), value: defaultValue(t), props: t.k === 'enum' ? { items: [...t.items] } : {},
    };
    items.push(item);
    return item;
  };

  const inItems = inGroups.map((g, row) => {
    const { type, label } = info(g[0].from);
    const item = makeItem('control', type, label, row);
    nodes.push({ id: item.id, kind: 'terminal', x: 20, y: 40 + row * 60, config: { item: item.id } });
    for (const w of g) childWire({ node: item.id, port: 'value' }, { node: w.to.node, port: w.to.port });
    return item;
  });
  const outItems = outGroups.map((g, row) => {
    const { type, label } = info(g[0].from);
    const item = makeItem('indicator', type, label, row);
    nodes.push({ id: item.id, kind: 'terminal', x: maxX + dx + 80, y: 40 + row * 60, config: { item: item.id } });
    childWire({ node: g[0].from.node, port: g[0].from.port }, { node: item.id, port: 'value' });
    return item;
  });
  child.panel.items = items;
  child.diagram = { nodes, wires, notes: [] };
  child.connector = { inputs: inItems.map((i) => i.id), outputs: outItems.map((i) => i.id) };

  // ---- The parent -------------------------------------------------------------------
  const frameIds = new Set(d.nodes.map((n) => n.id));
  let subId = 'sub1';
  for (let i = 2; frameIds.has(subId); i++) subId = `sub${i}`;
  const wireIds = new Set(d.wires.map((w) => w.id));
  let pw = 0;
  const parentWireId = () => {
    let id: string;
    do id = `w${++pw}`; while (wireIds.has(id));
    wireIds.add(id);
    return id;
  };
  d.nodes = d.nodes.filter((n) => !sel.has(n.id));
  d.wires = d.wires.filter((w) => !sel.has(w.from.node) && !sel.has(w.to.node));
  d.nodes.push({ id: subId, kind: 'sub', x: minX, y: minY, config: { path: childRelPath } });
  inGroups.forEach((g, k) => {
    d.wires.push({ id: parentWireId(), from: { ...g[0].from }, to: { node: subId, port: `in:${inItems[k].id}` } });
  });
  outGroups.forEach((g, k) => {
    for (const w of g) d.wires.push({ id: parentWireId(), from: { node: subId, port: `out:${outItems[k].id}` }, to: { ...w.to } });
  });
  return { parent, child };
}

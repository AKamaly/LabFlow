// Wire type inference for drawing: which DataType each wire carries, frame by frame.
// The compiler is the authority for errors; this only colours wires and checks drops.
import { isDataType, resolvePorts, type NodeDef, type PortType } from '../../engine/registry';
import { isAssignable, isNumericScalar, type DataType } from '../../shared/types/datatype';
import type { Diagram, DiagramNode, FramePath, PanelItem } from '../../shared/model/types';
import type { CatalogLike } from '../store/catalog';
import { innerFrame, isLoop, isStructure, shiftsOf, tunnelsOf } from './model';
import { isExtraStructure } from './structure-extras';
import { eventDataPorts } from './event-frames';

export interface FrameTypes {
  /** wire id -> carried type */
  wires: Map<string, DataType>;
  /** '<nodeId>.<port>' -> output type ('@in.<port>' for the frame's implicit inputs) */
  outs: Map<string, DataType>;
}
export type TypeMap = Map<FramePath, FrameTypes>;

interface Ctx { catalog: CatalogLike; items: Map<string, PanelItem>; out: TypeMap }

export function inferTypes(diagram: Diagram, catalog: CatalogLike, items: PanelItem[] = []): TypeMap {
  const out: TypeMap = new Map();
  inferFrame(diagram, '', null, { catalog, items: new Map(items.map((i) => [i.id, i])), out });
  return out;
}

function topo(d: Diagram): DiagramNode[] {
  const ids = new Set(d.nodes.map((n) => n.id));
  const indeg = new Map(d.nodes.map((n) => [n.id, 0]));
  const next = new Map<string, string[]>();
  for (const w of d.wires) {
    if (!ids.has(w.from.node) || !ids.has(w.to.node)) continue;
    indeg.set(w.to.node, (indeg.get(w.to.node) ?? 0) + 1);
    next.set(w.from.node, [...(next.get(w.from.node) ?? []), w.to.node]);
  }
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const queue = d.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const order: DiagramNode[] = [];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(byId.get(id)!);
    for (const m of next.get(id) ?? []) {
      indeg.set(m, indeg.get(m)! - 1);
      if (indeg.get(m) === 0) queue.push(m);
    }
  }
  for (const n of d.nodes) if (!seen.has(n.id)) order.push(n); // cycles: still give them types
  return order;
}

function inferFrame(d: Diagram, frame: FramePath, innerIn: Map<string, DataType> | null, ctx: Ctx): FrameTypes {
  const ft: FrameTypes = { wires: new Map(), outs: new Map() };
  ctx.out.set(frame, ft);
  if (innerIn) for (const [p, t] of innerIn) ft.outs.set(`@in.${p}`, t);
  const incoming = new Map<string, Diagram['wires']>();
  for (const w of d.wires) incoming.set(w.to.node, [...(incoming.get(w.to.node) ?? []), w]);
  for (const n of topo(d)) {
    const inTypes: Record<string, DataType> = {};
    for (const w of incoming.get(n.id) ?? []) {
      const t = ft.outs.get(`${w.from.node}.${w.from.port}`);
      if (t) inTypes[w.to.port] = t;
    }
    for (const [p, t] of Object.entries(nodeOutputs(n, frame, inTypes, ctx))) ft.outs.set(`${n.id}.${p}`, t);
  }
  for (const w of d.wires) {
    const t = ft.outs.get(`${w.from.node}.${w.from.port}`);
    if (t) ft.wires.set(w.id, t);
  }
  return ft;
}

function isType(v: unknown): v is DataType {
  return !!v && typeof v === 'object' && typeof (v as { k?: unknown }).k === 'string';
}

function nodeOutputs(n: DiagramNode, frame: FramePath, inTypes: Record<string, DataType>, ctx: Ctx): Record<string, DataType> {
  if (n.kind === 'terminal') {
    const item = ctx.items.get(String(n.config['item']));
    return item && item.role === 'control' ? { value: item.type } : {};
  }
  if (n.kind === 'const') return { value: isType(n.config['type']) ? n.config['type'] : { k: 'f64' } };
  if (n.kind === 'sub') return {};
  if (isStructure(n.kind) || isExtraStructure(n.kind)) return structureOutputs(n, frame, inTypes, ctx);
  const meta = ctx.catalog.get(n.kind);
  const ports = ctx.catalog.ports(n.kind, n.config);
  if (!meta || !ports) return {};
  const def = { ...meta, inputs: ports.inputs, outputs: ports.outputs, config: undefined } as unknown as NodeDef;
  const r = resolvePorts(def, n.config, inTypes);
  const out: Record<string, DataType> = {};
  if ('error' in r) {
    for (const p of ports.outputs) if (isDataType(p.type)) out[p.id] = p.type;
  } else {
    for (const p of r.outputs) out[p.id] = p.type;
  }
  return out;
}

function structureOutputs(n: DiagramNode, frame: FramePath, inTypes: Record<string, DataType>, ctx: Ctx): Record<string, DataType> {
  const loop = isLoop(n.kind);
  const tunnels = tunnelsOf(n);
  const innerIn = new Map<string, DataType>();
  for (const t of tunnels) {
    if (t.dir !== 'in') continue;
    const T = inTypes[`tun:${t.id}`];
    if (T) innerIn.set(`tun:${t.id}`, loop && t.mode === 'index' && T.k === 'array' ? T.of : T);
  }
  for (const s of shiftsOf(n)) innerIn.set(`sr:${s.id}`, s.type);
  if (loop) innerIn.set('i', { k: 'i32' });
  const fromInside = new Map<string, DataType>();
  for (const f of n.frames ?? []) {
    // Event frames add their event data ports to `@in`.
    let frameIn = innerIn;
    if (n.kind === 'event') {
      frameIn = new Map(innerIn);
      for (const p of eventDataPorts(f, ctx.items)) if (p.type) frameIn.set(p.id, p.type);
    }
    const ft = inferFrame(f.diagram, innerFrame(frame, n.id, f.id), frameIn, ctx);
    for (const w of f.diagram.wires) {
      if (w.to.node !== '@out' || fromInside.has(w.to.port)) continue;
      const T = ft.wires.get(w.id);
      if (T) fromInside.set(w.to.port, T);
    }
  }
  const out: Record<string, DataType> = {};
  for (const t of tunnels) {
    if (t.dir !== 'out') continue;
    const T = fromInside.get(`tun:${t.id}`);
    if (T) out[`tun:${t.id}`] = loop && (t.mode === 'index' || t.mode === 'conditional') ? { k: 'array', of: T } : T;
  }
  for (const s of shiftsOf(n)) out[`sr:${s.id}`] = s.type;
  return out;
}

/** Whether a value of type `t` may be wired to a port declared as `p`. Generic ports are lenient. */
export function accepts(p: PortType, t: DataType): boolean {
  if (isDataType(p)) return isAssignable(t, p) !== false;
  if ('any' in p || 'sameAs' in p || 'elementOf' in p || 'shapeOf' in p || 'payloadOf' in p) return true;
  if ('numeric' in p) {
    let cur = t;
    while (cur.k === 'array') cur = cur.of;
    return isNumericScalar(cur);
  }
  return t.k === 'array' && accepts(p.arrayOf, t.of);
}

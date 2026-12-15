// toFlow: the pure mapping from a program diagram to xyflow nodes and edges.
import type { Edge, Node } from '@xyflow/react';
import { portTypeLabel, type PortDef } from '../../engine/registry';
import type { CompileError } from '../../engine/contracts';
import { arrayDepth, typeLabel, wireClass, type DataType, type WireClass } from '../../shared/types/datatype';
import type { Diagram, DiagramNode, FramePath, PanelItem } from '../../shared/model/types';
import type { CatalogLike } from '../store/catalog';
import { inferTypes, type FrameTypes, type TypeMap } from './infer';
import { extraFrameLabel, inplacePairViews, isExtraStructure, type InplacePairView } from './structure-extras';
import { flowId, frameLabel, innerFrame, isStructure, shiftsOf, splitFrame, tunnelsOf, type Shift, type Tunnel } from './model';
import { eventDataPorts, eventFrameRows } from './event-frames';
import { t as tr } from '../i18n';

export { flowId } from './model';

export interface PortView { id: string; label: string; typeLabel: string; wireClass: WireClass }

interface Base extends Record<string, unknown> { frame: FramePath; nodeId: string; kind: string; errors: string[] }
export interface LfNodeData extends Base { title: string; glyph: string; label?: string; inputs: PortView[]; outputs: PortView[]; unknown: boolean }
export interface TerminalData extends Base { itemLabel: string; typeLabel: string; role: 'control' | 'indicator'; wireClass: WireClass }
export interface ConstData extends Base { type: DataType; value: unknown; typeLabel: string; wireClass: WireClass }
export interface StructureData extends Base {
  frames: { id: string; label: string; isDefault: boolean; rows?: string[] }[];
  /** Event structure: the shown frame's event data ports on the inner left border. */
  eventPorts?: PortView[];
  visibleFrame: string;
  innerFrame: FramePath;
  tunnels: (Tunnel & { wireClass: WireClass })[];
  shifts: (Shift & { wireClass: WireClass })[];
  stopWhen: 'true' | 'false';
  /** For Loop: the stop terminal is on. */
  stopTerminal?: boolean;
  /** In Place Element (shell integration 3): the border pairs, drawn below the tunnels. */
  pairs?: InplacePairView[];
}
export interface WireData extends Record<string, unknown> { wireClass: WireClass; depth: number; broken: boolean; coerced: boolean; frame: FramePath; wireId: string;
  /** Integer or floating point, for number wires (the Classic layout draws them in two shades). */
  numeric?: 'int' | 'float' }

export type FlowNode =
  | Node<LfNodeData, 'lfNode'>
  | Node<TerminalData, 'lfTerminal'>
  | Node<ConstData, 'lfConst'>
  | Node<StructureData, 'lfStructure'>;
export type FlowEdge = Edge<WireData, 'lfWire'>;

export interface ToFlowOptions {
  /** Panel items, for terminal labels and types. */
  items?: PanelItem[];
  /** Which frame each Case or Sequence shows, keyed `<frame>|<nodeId>`. Default: the first frame. */
  visibleFrames?: Record<string, string>;
  /** Precomputed types (DiagramEditor reuses them for connection checks). */
  types?: TypeMap;
}

export const STRUCTURE_DEFAULT = { w: 320, h: 200 };

/** Handle ids: `i:` node input, `o:` node output, `ii:` a frame's @in output, `io:` a frame's @out input. */
export type HandleSide = 'i' | 'o' | 'ii' | 'io';
export function handleId(side: HandleSide, port: string): string {
  return `${side}:${port}`;
}
export function parseHandle(h: string | null | undefined): { side: HandleSide; port: string } | null {
  if (!h) return null;
  const i = h.indexOf(':');
  if (i < 0) return null;
  return { side: h.slice(0, i) as HandleSide, port: h.slice(i + 1) };
}

/** Number wires say whether they carry integers or floating point (lists by their element). */
export function numericOf(t: DataType | undefined): { numeric?: 'int' | 'float' } {
  let e = t;
  while (e?.k === 'array') e = e.of;
  if (!e) return {};
  if (['f64', 'c128', 'f32', 'ext', 'c64'].includes(e.k)) return { numeric: 'float' };
  if (['i32', 'u32', 'u8', 'i16', 'u16', 'i64', 'i8', 'u64', 'enum'].includes(e.k)) return { numeric: 'int' };
  return {};
}

function cls(t: DataType | undefined): WireClass {
  return t ? wireClass(t) : 'other';
}

function portViews(ports: PortDef[], types: (id: string) => DataType | undefined): PortView[] {
  return ports.map((p) => {
    const t = types(p.id) ?? (('k' in p.type) ? (p.type as DataType) : undefined);
    return { id: p.id, label: p.label, typeLabel: t ? typeLabel(t) : portTypeLabel(p.type), wireClass: cls(t) };
  });
}

export function toFlow(
  diagram: Diagram,
  frame: FramePath,
  reg: CatalogLike,
  errors: CompileError[],
  coercions: Set<string>,
  opts: ToFlowOptions = {},
): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const items = new Map((opts.items ?? []).map((i) => [i.id, i]));
  const types = opts.types ?? inferTypes(diagram, reg, opts.items ?? []);
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  walk(diagram, frame, undefined);
  return { nodes, edges };

  function walk(d: Diagram, fr: FramePath, parentFlowId: string | undefined): void {
    const ft: FrameTypes = types.get(fr) ?? { wires: new Map(), outs: new Map() };
    const incoming = new Map<string, DataType>();
    for (const w of d.wires) {
      const t = ft.wires.get(w.id);
      if (t) incoming.set(`${w.to.node}.${w.to.port}`, t);
    }
    const nodeErrors = (id: string) => errors.filter((e) => e.frame === fr && e.nodeId === id && !e.wireId).map((e) => e.message);

    for (const n of d.nodes) {
      const id = flowId(fr, n.id);
      const common = {
        id,
        position: { x: n.x, y: n.y },
        // No `extent: 'parent'`: a node can be dragged out of its structure (DiagramEditor reparents it on drop).
        ...(parentFlowId ? { parentId: parentFlowId } : {}),
      };
      const base = { frame: fr, nodeId: n.id, kind: n.kind, errors: nodeErrors(n.id) };
      if (n.kind === 'terminal') {
        const item = items.get(String(n.config['item']));
        // A label is decoration only: its terminal carries nothing, so the diagram does not show it (I1).
        if (item?.kind === 'label') continue;
        const t = item?.type;
        nodes.push({ ...common, type: 'lfTerminal', data: { ...base, itemLabel: item?.label ?? tr('toFlow.missingItem'),
          typeLabel: t ? typeLabel(t) : '', role: item?.role ?? 'control', wireClass: cls(t) } });
      } else if (n.kind === 'const') {
        const t = (n.config['type'] as DataType | undefined) ?? { k: 'f64' };
        nodes.push({ ...common, type: 'lfConst', data: { ...base, type: t, value: n.config['value'], typeLabel: typeLabel(t), wireClass: cls(t) } });
      } else if (isStructure(n.kind) || isExtraStructure(n.kind)) {
        structure(n, fr, common, base, ft, incoming);
      } else {
        nodes.push({ ...common, type: 'lfNode', data: { ...base, ...primitive(n, fr, ft, incoming) } });
      }
    }

    for (const w of d.wires) {
      const src = endpoint(fr, w.from.node, w.from.port, 'from');
      const dst = endpoint(fr, w.to.node, w.to.port, 'to');
      if (!src || !dst) continue;
      const t = ft.wires.get(w.id);
      const id = flowId(fr, w.id);
      const broken = errors.some((e) => e.frame === fr && e.wireId === w.id);
      edges.push({
        id, type: 'lfWire', source: src.node, sourceHandle: src.handle, target: dst.node, targetHandle: dst.handle,
        ...(parentFlowId ? { zIndex: 1 } : {}),
        data: { wireClass: cls(t), depth: t ? arrayDepth(t) : 0, broken, coerced: coercions.has(id), frame: fr, wireId: w.id, ...numericOf(t) },
      });
    }
  }

  function endpoint(fr: FramePath, node: string, port: string, end: 'from' | 'to'): { node: string; handle: string } | null {
    if (node === '@in' || node === '@out') {
      const s = splitFrame(fr);
      if (!s) return null;
      return { node: flowId(s.parent, s.node), handle: handleId(node === '@in' ? 'ii' : 'io', port) };
    }
    return { node: flowId(fr, node), handle: handleId(end === 'from' ? 'o' : 'i', port) };
  }

  function primitive(n: DiagramNode, fr: FramePath, ft: FrameTypes, incoming: Map<string, DataType>) {
    const meta = reg.get(n.kind);
    if (n.kind === 'sub') {
      const path = String(n.config['path'] ?? '');
      const name = path.split('/').pop()?.replace(/\.lfp$/, '') || tr('toFlow.subprogram');
      return { title: name, glyph: name.slice(0, 3), label: n.label, unknown: false, ...subPorts(n, fr, ft, incoming) };
    }
    const ports = reg.ports(n.kind, n.config);
    if (!meta || !ports) {
      return { title: n.kind, glyph: '?', label: n.label, unknown: true, inputs: [], outputs: [] };
    }
    return {
      title: meta.title, glyph: meta.glyph, label: n.label, unknown: false,
      inputs: portViews(ports.inputs, (p) => incoming.get(`${n.id}.${p}`)),
      outputs: portViews(ports.outputs, (p) => ft.outs.get(`${n.id}.${p}`)),
    };
  }

  // A subprogram's connector lives in another file; until that is loaded, its ports are the wired ones.
  function subPorts(n: DiagramNode, fr: FramePath, ft: FrameTypes, incoming: Map<string, DataType>) {
    void fr;
    const d = diagramOf(fr);
    const ins = [...new Set(d.wires.filter((w) => w.to.node === n.id).map((w) => w.to.port))];
    const outs = [...new Set(d.wires.filter((w) => w.from.node === n.id).map((w) => w.from.port))];
    const view = (id: string, t: DataType | undefined): PortView =>
      ({ id, label: id.replace(/^(in|out):/, ''), typeLabel: t ? typeLabel(t) : '', wireClass: cls(t) });
    return {
      inputs: ins.map((p) => view(p, incoming.get(`${n.id}.${p}`))),
      outputs: outs.map((p) => view(p, ft.outs.get(`${n.id}.${p}`) ?? ft.wires.get(d.wires.find((w) => w.from.node === n.id && w.from.port === p)!.id))),
    };
  }

  function diagramOf(fr: FramePath): Diagram {
    if (!fr) return diagram;
    let cur = diagram;
    const parts = fr.split('/');
    for (let i = 0; i < parts.length; i += 2) {
      const f = cur.nodes.find((x) => x.id === parts[i])?.frames?.find((x) => x.id === parts[i + 1]);
      if (!f) return { nodes: [], wires: [], notes: [] };
      cur = f.diagram;
    }
    return cur;
  }

  function structure(
    n: DiagramNode, fr: FramePath, common: Pick<FlowNode, 'id' | 'position' | 'parentId' | 'extent'>,
    base: Base, ft: FrameTypes, incoming: Map<string, DataType>,
  ): void {
    const frames = n.frames ?? [];
    const visible = opts.visibleFrames?.[`${fr}|${n.id}`];
    const shown = frames.find((f) => f.id === visible) ?? frames[0];
    const inner = shown ? innerFrame(fr, n.id, shown.id) : '';
    const tunnels = tunnelsOf(n).map((t) => {
      const T = t.dir === 'in' ? incoming.get(`${n.id}.tun:${t.id}`) : ft.outs.get(`${n.id}.tun:${t.id}`);
      return { ...t, wireClass: cls(T) };
    });
    nodes.push({
      ...common,
      type: 'lfStructure',
      dragHandle: '.lf-struct-drag',
      width: n.w ?? STRUCTURE_DEFAULT.w,
      height: n.h ?? STRUCTURE_DEFAULT.h,
      data: {
        ...base,
        frames: frames.map((f, i) => (n.kind === 'event'
          ? { id: f.id, label: eventFrameRows(f, items).join(', '), isDefault: false, rows: eventFrameRows(f, items) }
          : { id: f.id, label: n.kind.startsWith('disable.') ? extraFrameLabel(n.kind, f, i) : frameLabel(n.kind, i, f.match, f.isDefault),
            isDefault: !!f.isDefault })),
        ...(n.kind === 'event' && shown ? { eventPorts: eventDataPorts(shown, items).map((p) => ({ id: p.id, label: p.label,
          typeLabel: p.type ? typeLabel(p.type) : '', wireClass: cls(p.type) })) } : {}),
        visibleFrame: shown?.id ?? '',
        innerFrame: inner,
        tunnels,
        shifts: shiftsOf(n).map((s) => ({ ...s, wireClass: cls(s.type) })),
        stopWhen: n.config['stopWhen'] === 'false' ? 'false' : 'true',
        ...(n.kind === 'loop.for' && n.config['stopTerminal'] === true ? { stopTerminal: true } : {}),
        ...(n.kind === 'inplace' ? { pairs: inplacePairViews(n, (p) => incoming.get(`${n.id}.pair:${p}`)) } : {}),
      },
    });
    if (shown) walk(shown.diagram, inner, common.id);
  }
}

/** The type each wire carries is also what WireEdge needs for width: 2 px scalars, lists 3.5 + 1 per extra depth, records 4. */
export function wireWidth(data: Pick<WireData, 'wireClass' | 'depth'>): number {
  if (data.depth > 0) return 3.5 + (data.depth - 1);
  return data.wireClass === 'record' ? 4 : 2;
}

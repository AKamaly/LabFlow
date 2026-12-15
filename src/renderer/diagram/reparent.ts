// Moving diagram nodes from one frame to another (a drag into or out of a structure). The nodes really change
// frame in the model, and every wire they had survives: wires that now cross a structure border get tunnels, and a
// tunnel that only carried the wire between the moved node and the structure it entered (or left) is dissolved, so
// a control dragged into the loop it fed wires straight to its consumers, as in LabVIEW.
import { applyOp, resolveFrame } from '../../shared/model/apply';
import type { DiagramNode, EditOp, FramePath, PortRef, ProgramDoc, Wire } from '../../shared/model/types';
import { connectOps } from './connect-ops';
import { flowId, freshId, splitFrame, tunnelsOf } from './model';

export interface MoveTarget { id: string; x: number; y: number }

export interface ReparentResult {
  ops: EditOp[];
  /** Old id in `from` to new id in `to` (ids are only unique per frame, so a node can be renamed on the way). */
  ids: Map<string, string>;
  /** Wires that could not be kept (a node moved into the structure that both feeds and reads it, for example). */
  dropped: number;
}

function pairs(frame: FramePath): [string, string][] {
  if (!frame) return [];
  const parts = frame.split('/');
  const out: [string, string][] = [];
  for (let i = 0; i < parts.length; i += 2) out.push([parts[i], parts[i + 1]]);
  return out;
}

const join = (ps: [string, string][]): FramePath => ps.map((p) => p.join('/')).join('/');

/** True when `frame` is `id`'s own inside (or deeper), with `id` sitting in `parent`. */
export function isInside(frame: FramePath, parent: FramePath, id: string): boolean {
  return `${frame}/`.startsWith(`${flowId(parent, id)}/`);
}

/** The frames on the way from `from` to `to`, one structure border per step. */
function steps(from: FramePath, to: FramePath): FramePath[] {
  const a = pairs(from);
  const b = pairs(to);
  let k = 0;
  while (k < a.length && k < b.length && a[k][0] === b[k][0] && a[k][1] === b[k][1]) k++;
  const out: FramePath[] = [];
  for (let i = a.length - 1; i >= k; i--) out.push(join(a.slice(0, i)));
  for (let i = k + 1; i <= b.length; i++) out.push(join(b.slice(0, i)));
  return out;
}

class Work {
  ops: EditOp[] = [];
  dropped = 0;
  constructor(public doc: ProgramDoc) {}
  emit(op: EditOp): void {
    this.doc = applyOp(this.doc, op);
    this.ops.push(op);
  }
  frame(f: FramePath) {
    return resolveFrame(this.doc.diagram, f);
  }
  node(f: FramePath, id: string): DiagramNode | undefined {
    return this.frame(f).nodes.find((n) => n.id === id);
  }
  wireId(f: FramePath): string {
    return freshId('w', this.frame(f).wires.map((w) => w.id));
  }
  connect(f: FramePath, from: PortRef, to: PortRef): void {
    this.emit({ op: 'connect', frame: f, wire: { id: this.wireId(f), from: { ...from }, to: { ...to } } });
  }
  route(from: { frame: FramePath; ref: PortRef }, to: { frame: FramePath; ref: PortRef }): void {
    for (const op of connectOps(this.doc, from, to)) this.emit(op);
  }
  /** Removes tunnel `tid` of structure `sid` (in `f`) and every wire on it, inside and outside. */
  removeTunnel(f: FramePath, sid: string, tid: string): void {
    const s = this.node(f, sid);
    if (!s) return;
    const port = `tun:${tid}`;
    const outer = this.frame(f).wires.filter((w) => (w.to.node === sid && w.to.port === port) || (w.from.node === sid && w.from.port === port));
    if (outer.length) this.emit({ op: 'deleteItems', frame: f, ids: outer.map((w) => w.id) });
    for (const fr of s.frames ?? []) {
      const inner = fr.diagram.wires.filter((w) => (w.from.node === '@in' && w.from.port === port) || (w.to.node === '@out' && w.to.port === port));
      if (inner.length) this.emit({ op: 'deleteItems', frame: `${flowId(f, sid)}/${fr.id}`, ids: inner.map((w) => w.id) });
    }
    this.emit({ op: 'setNodeConfig', frame: f, id: sid, config: { tunnels: tunnelsOf(this.node(f, sid)!).filter((t) => t.id !== tid) } });
  }
  /** Wires inside any frame of structure `sid` that read its input tunnel `port`. */
  innerReaders(f: FramePath, sid: string, port: string): number {
    return (this.node(f, sid)?.frames ?? []).reduce((k, fr) => k + fr.diagram.wires.filter((w) => w.from.node === '@in' && w.from.port === port).length, 0);
  }
}

function idPrefix(id: string): string {
  return /^[A-Za-z]+/.exec(id)?.[0] ?? 'n';
}

/** One border: `to` is the frame just outside `from`, or a frame of a structure that sits in `from`. */
function step(w: Work, from: FramePath, ids: string[], to: FramePath): Map<string, string> {
  const src = w.frame(from);
  const moving = new Set(ids);
  const nodes = src.nodes.filter((n) => moving.has(n.id));
  const internal = src.wires.filter((x) => moving.has(x.from.node) && moving.has(x.to.node));
  const external = src.wires.filter((x) => moving.has(x.from.node) !== moving.has(x.to.node));

  const taken = new Set(w.frame(to).nodes.map((n) => n.id));
  // Going out, the moved nodes leave a frame of a structure that sits in `to`; that structure keeps its id.
  const map = new Map<string, string>();
  for (const n of nodes) {
    const id = taken.has(n.id) ? freshId(idPrefix(n.id), [...taken]) : n.id;
    taken.add(id);
    map.set(n.id, id);
  }

  w.emit({ op: 'deleteItems', frame: from, ids: nodes.map((n) => n.id) });
  for (const n of nodes) w.emit({ op: 'addNode', frame: to, node: { ...structuredClone(n), id: map.get(n.id)! } });
  for (const x of internal) {
    w.connect(to, { node: map.get(x.from.node)!, port: x.from.port }, { node: map.get(x.to.node)!, port: x.to.port });
  }

  const goingIn = to.length > from.length;
  for (const x of external) external1(w, from, to, goingIn, map, x, moving.has(x.from.node));
  return map;
}

function external1(w: Work, from: FramePath, to: FramePath, goingIn: boolean, map: Map<string, string>, x: Wire, movedIsSource: boolean): void {
  const m: PortRef = movedIsSource ? { node: map.get(x.from.node)!, port: x.from.port } : { node: map.get(x.to.node)!, port: x.to.port };
  const far: PortRef = movedIsSource ? x.to : x.from;

  if (goingIn) {
    const s = splitFrame(to)!;   // s.parent === from
    if (far.node === s.node) {
      // The moved node was wired to the structure it is entering.
      const t = far.port.startsWith('tun:') ? tunnelsOf(w.node(from, s.node)!).find((y) => `tun:${y.id}` === far.port) : undefined;
      if (t && movedIsSource && t.dir === 'in' && t.mode === 'value') {
        // It fed an input tunnel: it now feeds that tunnel's readers in this frame directly.
        for (const r of w.frame(to).wires.filter((y) => y.from.node === '@in' && y.from.port === far.port)) w.connect(to, m, r.to);
        if (w.innerReaders(from, s.node, far.port) === 0) w.removeTunnel(from, s.node, t.id);
        return;
      }
      if (t && !movedIsSource && t.dir === 'out' && t.mode !== 'index') {
        // It read an output tunnel: it now reads what feeds that tunnel in this frame.
        const feed = w.frame(to).wires.find((y) => y.to.node === '@out' && y.to.port === far.port);
        if (feed) w.connect(to, feed.from, m);
        const single = (w.node(from, s.node)!.frames ?? []).length === 1;
        const stillRead = w.frame(from).wires.some((y) => y.from.node === s.node && y.from.port === far.port);
        if (single && !stillRead) w.removeTunnel(from, s.node, t.id);
        return;
      }
      w.dropped++;   // its count, selector, shift register or auto-indexed tunnel: the wire would loop back on itself
      return;
    }
  } else {
    const s = splitFrame(from)!;   // s.parent === to
    const st = w.node(to, s.node);
    const t = far.port.startsWith('tun:') && st ? tunnelsOf(st).find((y) => `tun:${y.id}` === far.port) : undefined;
    if (t && !movedIsSource && far.node === '@in' && t.dir === 'in' && t.mode === 'value') {
      // It read an input tunnel: outside, it reads what fed that tunnel.
      const feed = w.frame(to).wires.find((y) => y.to.node === s.node && y.to.port === far.port);
      if (feed) w.connect(to, feed.from, m);
      if (w.innerReaders(to, s.node, far.port) === 0) w.removeTunnel(to, s.node, t.id);
      return;
    }
    if (t && movedIsSource && far.node === '@out' && t.dir === 'out' && t.mode !== 'index' && (st!.frames ?? []).length === 1) {
      // It fed an output tunnel of a one-frame structure: outside, it feeds that tunnel's readers.
      for (const r of w.frame(to).wires.filter((y) => y.from.node === s.node && y.from.port === far.port)) w.connect(to, m, r.to);
      w.removeTunnel(to, s.node, t.id);
      return;
    }
  }
  if (movedIsSource) w.route({ frame: to, ref: m }, { frame: from, ref: far });
  else w.route({ frame: from, ref: far }, { frame: to, ref: m });
}

/**
 * The ops that move nodes `items` (ids in frame `from`) into frame `to`, at the given positions in `to`. Returns
 * null when there is nothing to do or the move is impossible (a structure dropped into itself).
 */
export function reparentOps(doc: ProgramDoc, from: FramePath, items: MoveTarget[], to: FramePath): ReparentResult | null {
  if (!items.length || from === to) return null;
  try {
    resolveFrame(doc.diagram, to);
  } catch {
    return null;
  }
  if (items.some((i) => isInside(to, from, i.id))) return null;
  const w = new Work(doc);
  let frame = from;
  let ids = items.map((i) => i.id);
  const total = new Map(ids.map((id) => [id, id]));
  for (const next of steps(from, to)) {
    const map = step(w, frame, ids, next);
    for (const [orig, cur] of total) total.set(orig, map.get(cur) ?? cur);
    ids = ids.map((id) => map.get(id) ?? id);
    frame = next;
  }
  w.emit({ op: 'moveNodes', frame: to, moves: items.map((i) => ({ id: total.get(i.id)!, x: i.x, y: i.y })) });
  return { ops: w.ops, ids: total, dropped: w.dropped };
}

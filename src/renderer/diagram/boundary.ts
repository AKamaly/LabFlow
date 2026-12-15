// Routing a wire across structure borders: one tunnel per border crossed.
import { resolveFrame } from '../../shared/model/apply';
import type { EditOp, FramePath, PortRef, ProgramDoc } from '../../shared/model/types';
import { freshId, isLoop, splitFrame, tunnelsOf, type Tunnel } from './model';

export interface Endpoint { frame: FramePath; ref: PortRef }

function pairs(frame: FramePath): string[][] {
  if (!frame) return [];
  const parts = frame.split('/');
  const out: string[][] = [];
  for (let i = 0; i < parts.length; i += 2) out.push([parts[i], parts[i + 1]]);
  return out;
}

const join = (ps: string[][]): FramePath => ps.map((p) => p.join('/')).join('/');

/**
 * The ops that wire `from` to `to` when they sit in different frames. Returns the tunnel `setNodeConfig`
 * for each border crossed plus a `connect` in every frame on the way. Going out of a loop makes a `last`
 * tunnel; out of a Case or Sequence a `value` tunnel; going in is always `value`.
 */
export function routeWireAcrossBoundary(doc: ProgramDoc, from: Endpoint, to: Endpoint): EditOp[] {
  const ops: EditOp[] = [];
  const wireIds = new Map<FramePath, Set<string>>();
  const newWireId = (frame: FramePath) => {
    let used = wireIds.get(frame);
    if (!used) {
      used = new Set(resolveFrame(doc.diagram, frame).wires.map((w) => w.id));
      wireIds.set(frame, used);
    }
    const id = freshId('w', used);
    used.add(id);
    return id;
  };
  const connect = (frame: FramePath, a: PortRef, b: PortRef) =>
    ops.push({ op: 'connect', frame, wire: { id: newWireId(frame), from: { ...a }, to: { ...b } } });
  const addTunnel = (frame: FramePath, nodeId: string, dir: 'in' | 'out'): string => {
    const node = resolveFrame(doc.diagram, frame).nodes.find((n) => n.id === nodeId);
    if (!node) throw new Error(`No structure "${nodeId}".`);
    const existing = tunnelsOf(node);
    const id = freshId('t', existing.map((t) => t.id));
    const mode: Tunnel['mode'] = dir === 'out' && isLoop(node.kind) ? 'last' : 'value';
    ops.push({ op: 'setNodeConfig', frame, id: nodeId, config: { tunnels: [...existing, { id, dir, mode }] } });
    return id;
  };

  const a = pairs(from.frame);
  const b = pairs(to.frame);
  let k = 0;
  while (k < a.length && k < b.length && a[k][0] === b[k][0] && a[k][1] === b[k][1]) k++;

  let cur = from.ref;
  let frame = from.frame;
  // Up and out of every structure between `from` and the common frame.
  while (pairs(frame).length > k) {
    const s = splitFrame(frame)!;
    const t = addTunnel(s.parent, s.node, 'out');
    connect(frame, cur, { node: '@out', port: `tun:${t}` });
    cur = { node: s.node, port: `tun:${t}` };
    frame = s.parent;
  }
  // Down and into every structure between the common frame and `to`.
  for (let i = k; i < b.length; i++) {
    const [node, frameId] = b[i];
    const t = addTunnel(frame, node, 'in');
    connect(frame, cur, { node, port: `tun:${t}` });
    cur = { node: '@in', port: `tun:${t}` };
    frame = join([...b.slice(0, i), [node, frameId]]);
  }
  connect(frame, cur, to.ref);
  return ops;
}

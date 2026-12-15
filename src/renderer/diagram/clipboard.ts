// Copy and paste of diagram nodes: the selected nodes plus the wires between them, pasted
// with new ids and offset by +24, +24. Terminals stay with their panel items, so they are not copied.
import type { Diagram, DiagramNode, EditOp, FramePath, Wire } from '../../shared/model/types';
import { freshId } from './model';

export const CLIP_MIME = 'application/x-labflow-nodes';
export interface ClipPayload { format: 'labflow.clip'; nodes: DiagramNode[]; wires: Wire[] }

export function copyItems(diagram: Diagram, ids: string[]): ClipPayload {
  const keep = new Set(ids);
  const nodes = diagram.nodes.filter((n) => keep.has(n.id) && n.kind !== 'terminal');
  const inSet = new Set(nodes.map((n) => n.id));
  const wires = diagram.wires.filter((w) => inSet.has(w.from.node) && inSet.has(w.to.node));
  return structuredClone({ format: 'labflow.clip', nodes, wires });
}

export function parseClip(text: string | undefined | null): ClipPayload | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as ClipPayload;
    return v && v.format === 'labflow.clip' && Array.isArray(v.nodes) && Array.isArray(v.wires) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Ops that add a copy of `clip` to `frame` (whose diagram is `target`). Returns the new node ids too. The copy is
 * offset by `offset`, or, with `at`, its top-left node goes to `at` (a paste where the user right-clicked). It then
 * steps down and right until no copied node sits exactly on a node already there, so a copy never hides under its
 * original or an earlier copy.
 */
export function pasteOps(clip: ClipPayload, frame: FramePath, target: Diagram, offset = 24, at?: { x: number; y: number }): { ops: EditOp[]; ids: string[] } {
  const nodeIds = target.nodes.map((n) => n.id);
  const wireIds = target.wires.map((w) => w.id);
  const map = new Map<string, string>();
  const ops: EditOp[] = [];
  let dx = offset;
  let dy = offset;
  if (at && clip.nodes.length) {
    dx = at.x - Math.min(...clip.nodes.map((n) => n.x));
    dy = at.y - Math.min(...clip.nodes.map((n) => n.y));
  }
  const occupied = new Set(target.nodes.map((n) => `${n.x},${n.y}`));
  const step = offset || 24;
  for (let i = 0; i < 64 && clip.nodes.some((n) => occupied.has(`${n.x + dx},${n.y + dy}`)); i++) {
    dx += step;
    dy += step;
  }
  for (const n of clip.nodes) {
    const id = freshId('n', nodeIds);
    nodeIds.push(id);
    map.set(n.id, id);
    ops.push({ op: 'addNode', frame, node: { ...structuredClone(n), id, x: n.x + dx, y: n.y + dy } });
  }
  for (const w of clip.wires) {
    const id = freshId('w', wireIds);
    wireIds.push(id);
    ops.push({ op: 'connect', frame, wire: { id, from: { node: map.get(w.from.node)!, port: w.from.port },
      to: { node: map.get(w.to.node)!, port: w.to.port } } });
  }
  return { ops, ids: [...map.values()] };
}

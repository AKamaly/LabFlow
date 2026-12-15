// Clean Up Diagram: a left-to-right dagre layout of one frame. Pure.
import dagre from '@dagrejs/dagre';
import type { Diagram } from '../../shared/model/types';
import { FRAME_IN, FRAME_OUT } from '../../shared/model/types';

export const RANK_SEP = 64;
export const NODE_SEP = 32;
const GRID = 8;
const DEFAULT_SIZE = { w: 96, h: 48 };

const snap = (v: number): number => Math.round(v / GRID) * GRID;

/**
 * New top-left positions for every node of `diagram`. `sizes` holds measured sizes by node id; a node's own
 * w/h is the second choice, then a default. Structures keep their size. The layout keeps the top-left corner
 * of the old bounding box, and every result is a multiple of 8.
 */
export function cleanUpFrame(diagram: Diagram, sizes: Record<string, { w: number; h: number }>): { id: string; x: number; y: number }[] {
  if (!diagram.nodes.length) return [];
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', ranksep: RANK_SEP, nodesep: NODE_SEP, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  const size = new Map<string, { w: number; h: number }>();
  for (const n of diagram.nodes) {
    const s = sizes[n.id] ?? (n.w && n.h ? { w: n.w, h: n.h } : DEFAULT_SIZE);
    const sz = { w: Math.max(1, Math.ceil(s.w)), h: Math.max(1, Math.ceil(s.h)) };
    size.set(n.id, sz);
    g.setNode(n.id, { width: sz.w, height: sz.h });
  }
  const seen = new Set<string>();
  for (const w of diagram.wires) {
    const a = w.from.node, b = w.to.node;
    if (a === b || a === FRAME_IN || b === FRAME_OUT || !size.has(a) || !size.has(b)) continue;
    const key = `${a}>${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    g.setEdge(a, b);
  }
  dagre.layout(g);

  const minX = Math.min(...diagram.nodes.map((n) => n.x));
  const minY = Math.min(...diagram.nodes.map((n) => n.y));
  const raw = diagram.nodes.map((n) => {
    const p = g.node(n.id);
    const s = size.get(n.id)!;
    return { id: n.id, x: p.x - s.w / 2, y: p.y - s.h / 2 };
  });
  const ox = snap(minX) - Math.min(...raw.map((r) => r.x));
  const oy = snap(minY) - Math.min(...raw.map((r) => r.y));
  // The 64 and 32 gaps are multiples of 8, so snapping each corner never closes a gap.
  return raw.map((r) => ({ id: r.id, x: snap(r.x + ox), y: snap(r.y + oy) }));
}

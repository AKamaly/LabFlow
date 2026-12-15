// Positions for translated programs. Source positions are kept, moved so nothing sits at a negative
// coordinate and snapped to LabFlow's 8 px grid. Where the source has no position, nodes are laid out in columns by
// data flow. Structure sizes grow to fit their frames. Node positions inside a frame are relative to the structure,
// as in LabFlow's own diagrams.
//
// LabVIEW is a trademark of National Instruments.
import type { ControlKind, Diagram, DiagramNode, PanelItem } from '../shared/model/types';

export const GRID = 8;
const MARGIN = 16;
const COL_W = 160;
const ROW_H = 80;
const NODE_W = 96;
const NODE_H = 48;
const FRAME_PAD = 32;

export function snap(v: number): number {
  return Math.round(v / GRID) * GRID;
}

/** Size of a control kind on the panel when the source gives none (LabFlow's own default sizes). */
export const PANEL_SIZES: Record<ControlKind, { w: number; h: number }> = {
  numeric: { w: 96, h: 28 }, slider: { w: 200, h: 32 }, gauge: { w: 128, h: 128 }, toggle: { w: 80, h: 32 },
  button: { w: 88, h: 32 }, led: { w: 32, h: 32 }, text: { w: 160, h: 28 }, textArea: { w: 240, h: 96 },
  enum: { w: 144, h: 28 }, path: { w: 240, h: 28 }, resource: { w: 216, h: 28 }, table: { w: 320, h: 160 },
  array: { w: 200, h: 96 }, record: { w: 200, h: 120 }, chart: { w: 360, h: 200 }, graph: { w: 360, h: 200 },
  xyGraph: { w: 360, h: 200 }, errorBox: { w: 240, h: 56 }, label: { w: 120, h: 24 }, image: { w: 320, h: 240 }, composite: { w: 200, h: 120 },
  tab: { w: 360, h: 224 }, ring: { w: 144, h: 28 }, listbox: { w: 160, h: 112 }, multicolumnListbox: { w: 320, h: 136 }, tree: { w: 224, h: 160 },
  intensityGraph: { w: 360, h: 240 }, intensityChart: { w: 360, h: 240 }, digitalGraph: { w: 360, h: 200 },
};

/**
 * Lays out one diagram in place. `placed` holds the ids of nodes whose position came from the source.
 * Frames are laid out first, so a structure's size can fit its content.
 */
export function layoutDiagram(d: Diagram, placed: Set<string>): void {
  for (const n of d.nodes) for (const f of n.frames ?? []) layoutDiagram(f.diagram, placed);

  const loose = d.nodes.filter((n) => !placed.has(n.id));
  if (loose.length) placeByFlow(d, loose);

  for (const n of d.nodes) {
    if (!n.frames?.length) continue;
    let w = 0;
    let h = 0;
    for (const f of n.frames) {
      for (const c of f.diagram.nodes) {
        w = Math.max(w, c.x + (c.w ?? NODE_W));
        h = Math.max(h, c.y + (c.h ?? NODE_H));
      }
    }
    n.w = snap(Math.max(n.w ?? 0, w + FRAME_PAD, 160));
    n.h = snap(Math.max(n.h ?? 0, h + FRAME_PAD, 120));
  }

  // Shift so the top-left node sits at the margin, then snap.
  const xs = d.nodes.map((n) => n.x);
  const ys = d.nodes.map((n) => n.y);
  const dx = xs.length ? MARGIN - Math.min(...xs) : 0;
  const dy = ys.length ? MARGIN - Math.min(...ys) : 0;
  for (const n of d.nodes) {
    n.x = snap(n.x + Math.max(dx, 0));
    n.y = snap(n.y + Math.max(dy, 0));
  }
  for (const note of d.notes) {
    note.x = snap(Math.max(note.x, 0));
    note.y = snap(Math.max(note.y, 0));
  }
}

/** Columns by longest path from a source, rows in input order, to the right of any placed nodes. */
function placeByFlow(d: Diagram, loose: DiagramNode[]): void {
  const ids = new Set(loose.map((n) => n.id));
  const depth = new Map<string, number>(loose.map((n) => [n.id, 0]));
  for (let pass = 0; pass < loose.length; pass++) {
    let changed = false;
    for (const w of d.wires) {
      if (!ids.has(w.from.node) || !ids.has(w.to.node)) continue;
      const next = (depth.get(w.from.node) ?? 0) + 1;
      if (next > (depth.get(w.to.node) ?? 0) && next <= loose.length) {
        depth.set(w.to.node, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const placedNodes = d.nodes.filter((n) => !ids.has(n.id));
  const x0 = placedNodes.length ? Math.max(...placedNodes.map((n) => n.x + (n.w ?? NODE_W))) + COL_W / 2 : MARGIN;
  const rows = new Map<number, number>();
  for (const n of loose) {
    const col = depth.get(n.id) ?? 0;
    const row = rows.get(col) ?? 0;
    rows.set(col, row + 1);
    n.x = x0 + col * COL_W;
    n.y = MARGIN + row * ROW_H;
  }
}

/** Snaps panel items to the grid, keeps them on the panel, and returns a panel size that holds them all. */
export function layoutPanel(items: PanelItem[], size: { width?: number; height?: number }): { width: number; height: number } {
  let right = 0;
  let bottom = 0;
  for (const it of items) {
    it.x = snap(Math.max(it.x, 0));
    it.y = snap(Math.max(it.y, 0));
    it.w = Math.max(snap(it.w), GRID);
    it.h = Math.max(snap(it.h), GRID);
    right = Math.max(right, it.x + it.w);
    bottom = Math.max(bottom, it.y + it.h);
  }
  return {
    width: Math.max(snap(size.width ?? 0), snap(right + MARGIN), 400),
    height: Math.max(snap(size.height ?? 0), snap(bottom + MARGIN), 300),
  };
}

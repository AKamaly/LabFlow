// Panel layout, pure helpers for PanelEditor:
// - tab control pages: which items sit on which page (props.parent and props.page), which are hidden now, and the
//   page an item lands on when it is dropped or moved;
// - drawing order: props.z among siblings, children always in front of their container;
// - Bring to Front and Send to Back;
// - the panel during a run when its window resizes: anchors, "scale with pane", or every item scaled.
import type { EditOp, PanelItem, PanelResize, ProgramDoc } from '../../shared/model/types';
import { readingOrder as boxesInReadingOrder } from '../diagram/keynav';

export interface Box { x: number; y: number; w: number; h: number }

/** Height of a tab control's row of page captions. */
export const TAB_HEAD = 28;
const MIN_SIZE = 16;

export const parentOf = (p: PanelItem): string | undefined => {
  const v = p.props['parent'];
  return typeof v === 'string' && v ? v : undefined;
};
export const pageOf = (p: PanelItem): number => {
  const v = p.props['page'];
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0;
};
export const zOf = (p: PanelItem): number => (typeof p.props['z'] === 'number' ? (p.props['z'] as number) : 0);
export const isContainer = (p: PanelItem): boolean => p.kind === 'tab';

/** The parent of each item that has a container that exists, with cycles cut. */
function parents(items: readonly PanelItem[]): Map<string, string> {
  const byId = new Map(items.map((p) => [p.id, p]));
  const out = new Map<string, string>();
  for (const p of items) {
    const par = parentOf(p);
    if (par && par !== p.id && byId.has(par) && isContainer(byId.get(par)!)) out.set(p.id, par);
  }
  // A cycle (a hand-edited file) would hide its items forever: drop the link that closes it.
  for (const id of [...out.keys()]) {
    const seen = new Set([id]);
    let cur = out.get(id);
    while (cur !== undefined) {
      if (seen.has(cur)) {
        out.delete(id);
        break;
      }
      seen.add(cur);
      cur = out.get(cur);
    }
  }
  return out;
}

/** Items in drawing order: siblings by z (then file order), each container followed by its contents. */
export function drawOrder<T extends PanelItem>(items: readonly T[]): T[] {
  const par = parents(items);
  const kids = new Map<string | undefined, T[]>();
  for (const p of items) {
    const k = par.get(p.id);
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k)!.push(p);
  }
  const index = new Map(items.map((p, i) => [p.id, i]));
  const out: T[] = [];
  const walk = (parent: string | undefined) => {
    const list = [...(kids.get(parent) ?? [])].sort((a, b) => zOf(a) - zOf(b) || index.get(a.id)! - index.get(b.id)!);
    for (const p of list) {
      out.push(p);
      walk(p.id);
    }
  };
  walk(undefined);
  return out;
}

/**
 * Items in reading order, for Tab: rows top to bottom, left to right within a row, each container
 * followed by its contents. The editor draws them in this DOM order and stacks them by drawOrder with z-index.
 */
export function readingOrder<T extends PanelItem>(items: readonly T[]): T[] {
  const par = parents(items);
  const kids = new Map<string | undefined, T[]>();
  for (const p of items) {
    const k = par.get(p.id);
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k)!.push(p);
  }
  const out: T[] = [];
  const walk = (parent: string | undefined) => {
    for (const p of boxesInReadingOrder(kids.get(parent) ?? [])) {
      out.push(p);
      walk(p.id);
    }
  };
  walk(undefined);
  return out;
}

/** The ids plus everything inside them, at any depth. */
export function withDescendants(items: readonly PanelItem[], ids: Iterable<string>): Set<string> {
  const par = parents(items);
  const out = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [child, parent] of par) {
      if (out.has(parent) && !out.has(child)) {
        out.add(child);
        grew = true;
      }
    }
  }
  return out;
}

/** Items hidden because a tab control they sit in (at any depth) shows another page. */
export function hiddenByPages(items: readonly PanelItem[], shownPage: (tab: PanelItem) => number): Set<string> {
  const par = parents(items);
  const byId = new Map(items.map((p) => [p.id, p]));
  const hidden = new Set<string>();
  const memo = new Map<string, boolean>();
  const isHidden = (id: string): boolean => {
    if (memo.has(id)) return memo.get(id)!;
    const parent = par.get(id);
    let h = false;
    if (parent !== undefined) h = isHidden(parent) || shownPage(byId.get(parent)!) !== pageOf(byId.get(id)!);
    memo.set(id, h);
    return h;
  };
  for (const p of items) if (isHidden(p.id)) hidden.add(p.id);
  return hidden;
}

/** The page area of a tab control: its box below the caption row. */
export function pageArea(tab: Box): Box {
  return { x: tab.x, y: tab.y + TAB_HEAD, w: tab.w, h: Math.max(0, tab.h - TAB_HEAD) };
}

const inside = (b: Box, area: Box) => {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  return cx >= area.x && cx < area.x + area.w && cy >= area.y && cy < area.y + area.h;
};

/**
 * The tab control and page a box lands in: the front-most visible container whose page area holds the box's centre.
 * `exclude` are the items being moved (a container cannot go into itself or its contents).
 */
export function containerAt(items: readonly PanelItem[], box: Box, shownPage: (tab: PanelItem) => number,
  exclude: ReadonlySet<string> = new Set()): { parent: string; page: number } | null {
  const hidden = hiddenByPages(items, shownPage);
  const order = drawOrder(items);
  for (let i = order.length - 1; i >= 0; i--) {
    const c = order[i];
    if (!isContainer(c) || exclude.has(c.id) || hidden.has(c.id)) continue;
    if (inside(box, pageArea(c))) return { parent: c.id, page: shownPage(c) };
  }
  return null;
}

/** Props with the item placed on (or taken off) a page. Returns null when nothing changes. */
export function placedProps(p: PanelItem, at: { parent: string; page: number } | null): Record<string, unknown> | null {
  const cur = parentOf(p);
  if (at ? cur === at.parent && pageOf(p) === at.page : cur === undefined) return null;
  const props = { ...p.props };
  if (at) {
    props['parent'] = at.parent;
    props['page'] = at.page;
  } else {
    delete props['parent'];
    delete props['page'];
  }
  return props;
}

/**
 * After a move of `moved` (already at their new boxes in `items`): one updatePanelItem per moved item whose page
 * changes. Items whose container moved with them keep their place.
 */
export function regroupOps(items: readonly PanelItem[], moved: readonly string[], shownPage: (tab: PanelItem) => number): EditOp[] {
  const movedSet = withDescendants(items, moved);
  const par = parents(items);
  const ops: EditOp[] = [];
  for (const id of moved) {
    const p = items.find((x) => x.id === id);
    if (!p) continue;
    const parent = par.get(id);
    if (parent !== undefined && movedSet.has(parent)) continue;   // it travels inside its container
    const props = placedProps(p, containerAt(items, p, shownPage, withDescendants(items, [id])));
    if (props) ops.push({ op: 'updatePanelItem', id, patch: { props } });
  }
  return ops;
}

/** Bring to Front or Send to Back: the items go in front of (or behind) every sibling. */
export function zOrderOps(items: readonly PanelItem[], ids: readonly string[], where: 'front' | 'back'): EditOp[] {
  const par = parents(items);
  const chosen = items.filter((p) => ids.includes(p.id));
  const ops: EditOp[] = [];
  const groups = new Map<string | undefined, PanelItem[]>();
  for (const p of chosen) {
    const k = par.get(p.id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(p);
  }
  for (const [parent, list] of groups) {
    const others = items.filter((p) => par.get(p.id) === parent && !ids.includes(p.id)).map(zOf);
    if (!others.length) continue;   // nothing to go in front of or behind
    const sorted = drawOrder(list);   // they keep their order among themselves
    let z = where === 'front' ? Math.max(...others) + 1 : Math.min(...others) - sorted.length;
    for (const p of sorted) {
      const next = z++;
      if (next !== zOf(p)) ops.push({ op: 'updatePanelItem', id: p.id, patch: { props: { ...p.props, z: next } } });
    }
  }
  return ops;
}

/** The delete op for these items and everything on their pages. */
export function deleteOp(items: readonly PanelItem[], ids: readonly string[]): EditOp {
  const all = withDescendants(items, ids);
  return { op: 'deletePanelItems', ids: items.filter((p) => all.has(p.id)).map((p) => p.id) };
}

// ---- Window resize during a run -------------------------------------------------------------------------------

type AnchorX = 'left' | 'right' | 'center' | 'stretch';
type AnchorY = 'top' | 'bottom' | 'center' | 'stretch';
export const ANCHORS_X: AnchorX[] = ['left', 'right', 'center', 'stretch'];
export const ANCHORS_Y: AnchorY[] = ['top', 'bottom', 'center', 'stretch'];

const anchorX = (p: PanelItem): AnchorX => ((ANCHORS_X as string[]).includes(String(p.props['anchorX'])) ? p.props['anchorX'] as AnchorX : 'left');
const anchorY = (p: PanelItem): AnchorY => ((ANCHORS_Y as string[]).includes(String(p.props['anchorY'])) ? p.props['anchorY'] as AnchorY : 'top');

const shift = (a: AnchorX | AnchorY, d: number): { pos: number; size: number } => {
  if (a === 'right' || a === 'bottom') return { pos: d, size: 0 };
  if (a === 'center') return { pos: Math.round(d / 2), size: 0 };
  if (a === 'stretch') return { pos: 0, size: d };
  return { pos: 0, size: 0 };
};

/**
 * Where each item goes when the panel is `actual` in size instead of the `design` size it was drawn at.
 * - 'none': nothing moves.
 * - 'scale': every box scales with the panel.
 * - 'anchor': each item keeps its distance to the edges it is anchored to, and a stretched item grows. An item marked
 *   scaleWithPane stretches both ways, and the top-level items wholly right of (or below) it move with that edge.
 *   Items on a tab page follow the tab: they move with it and anchor to its growth.
 */
export function resizeLayout(items: readonly PanelItem[], design: { w: number; h: number }, actual: { w: number; h: number },
  mode: PanelResize | undefined): Map<string, Box> {
  const out = new Map<string, Box>();
  const dw = actual.w - design.w, dh = actual.h - design.h;
  if (!mode || mode === 'none' || (dw === 0 && dh === 0)) {
    for (const p of items) out.set(p.id, { x: p.x, y: p.y, w: p.w, h: p.h });
    return out;
  }
  if (mode === 'scale') {
    const sx = actual.w / Math.max(1, design.w), sy = actual.h / Math.max(1, design.h);
    for (const p of items) {
      out.set(p.id, { x: Math.round(p.x * sx), y: Math.round(p.y * sy), w: Math.max(MIN_SIZE, Math.round(p.w * sx)), h: Math.max(MIN_SIZE, Math.round(p.h * sy)) });
    }
    return out;
  }
  const par = parents(items);
  const kids = new Map<string | undefined, PanelItem[]>();
  for (const p of items) {
    const k = par.get(p.id);
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k)!.push(p);
  }
  const top = kids.get(undefined) ?? [];
  const pane = top.find((p) => p.props['scaleWithPane'] === true);
  const place = (list: PanelItem[], dx: number, dy: number, moveX: number, moveY: number, root: boolean) => {
    for (const p of list) {
      let ax: AnchorX = anchorX(p), ay: AnchorY = anchorY(p);
      if (root && pane) {
        if (p.id === pane.id) {
          ax = 'stretch';
          ay = 'stretch';
        } else {
          if (p.x >= pane.x + pane.w && ax === 'left') ax = 'right';
          if (p.y >= pane.y + pane.h && ay === 'top') ay = 'bottom';
        }
      }
      const sx = shift(ax, dx), sy = shift(ay, dy);
      const w = Math.max(MIN_SIZE, p.w + sx.size), h = Math.max(MIN_SIZE, p.h + sy.size);
      const box = { x: Math.max(0, p.x + moveX + sx.pos), y: Math.max(0, p.y + moveY + sy.pos), w, h };
      out.set(p.id, box);
      const inner = kids.get(p.id);
      if (inner) place(inner, w - p.w, h - p.h, box.x - p.x, box.y - p.y, false);
    }
  };
  place(top, dw, dh, 0, 0, true);
  return out;
}

// Keyboard navigation on the diagram, as pure geometry. Arrow keys move the selection to the nearest
// node in that direction; with nothing selected, the first node in reading order (top to bottom, left to right).
// Boxes are in one coordinate space (the editor passes absolute flow positions, so nested nodes compare fairly).

export type Dir = 'left' | 'right' | 'up' | 'down';

export interface Box { id: string; x: number; y: number; w: number; h: number }

/** The direction an arrow key names, or null for any other key. */
export function arrowDir(key: string): Dir | null {
  switch (key) {
    case 'ArrowLeft': return 'left';
    case 'ArrowRight': return 'right';
    case 'ArrowUp': return 'up';
    case 'ArrowDown': return 'down';
    default: return null;
  }
}

/** The offset one grid step moves a node in `dir`. */
export function stepDelta(dir: Dir, step: number): { dx: number; dy: number } {
  if (dir === 'left') return { dx: -step, dy: 0 };
  if (dir === 'right') return { dx: step, dy: 0 };
  if (dir === 'up') return { dx: 0, dy: -step };
  return { dx: 0, dy: step };
}

const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/**
 * The nearest box in `dir` from `from`: its centre must lie on that side of `from`'s centre. Distance along the
 * direction counts once, sideways distance counts twice, so a node straight ahead beats a closer one off to the side.
 * Ties go to reading order. Null when nothing lies that way.
 */
export function nearestInDirection(from: Box, boxes: readonly Box[], dir: Dir): string | null {
  const c0 = centre(from);
  let best: { id: string; score: number; box: Box } | null = null;
  for (const b of boxes) {
    if (b.id === from.id) continue;
    const c = centre(b);
    const dx = c.x - c0.x;
    const dy = c.y - c0.y;
    const ahead = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy;
    const side = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
    if (ahead <= 0.5) continue;
    const score = ahead + 2 * side;
    if (!best || score < best.score - 1e-6 || (Math.abs(score - best.score) <= 1e-6 && readingCompare(b, best.box) < 0)) {
      best = { id: b.id, score, box: b };
    }
  }
  return best?.id ?? null;
}

/** The nearest box in any direction (by centre distance, ties in reading order), or null when there is none. */
export function nearestAny(from: Box, boxes: readonly Box[]): string | null {
  const c0 = centre(from);
  let best: { box: Box; d: number } | null = null;
  for (const b of boxes) {
    if (b.id === from.id) continue;
    const c = centre(b);
    const d = Math.hypot(c.x - c0.x, c.y - c0.y);
    if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) <= 1e-6 && readingCompare(b, best.box) < 0)) best = { box: b, d };
  }
  return best?.box.id ?? null;
}

/** Reading order: rows top to bottom (boxes whose tops are within half the shorter height share a row), then left to right. */
export function readingCompare(a: Box, b: Box): number {
  const tol = Math.min(a.h, b.h) / 2;
  if (Math.abs(a.y - b.y) > tol) return a.y - b.y;
  return a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The boxes in reading order. */
export function readingOrder<T extends Box>(boxes: readonly T[]): T[] {
  // Sort by top first, then group into rows, so the row tolerance cannot make the order inconsistent.
  const byTop = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: T[][] = [];
  for (const b of byTop) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(b.y - row[0].y) <= Math.min(b.h, row[0].h) / 2) row.push(b);
    else rows.push([b]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x || a.y - b.y));
}

/** Where an arrow key takes the selection: the nearest box that way, or the first in reading order with no selection. */
export function moveSelection(current: string | null, boxes: readonly Box[], dir: Dir): string | null {
  const from = current ? boxes.find((b) => b.id === current) : undefined;
  if (!from) return readingOrder(boxes)[0]?.id ?? null;
  return nearestInDirection(from, boxes, dir);
}

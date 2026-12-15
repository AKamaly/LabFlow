// Graph cursors: where each one reads (snapped to the nearest sample of its plot), the delta between two, default
// positions, and which cursor a pointer grabs. Pure, no DOM.
import type { CursorProps } from '../../shared/charts';
import { lowerBound, type Series } from './plots';
import type { Range } from './scale';

export interface CursorReading { x: number; y: number }

/** The index of the sample whose x is nearest v (binary search on a sorted x). -1 for an empty plot. */
export function nearestIndex(x: ArrayLike<number>, v: number, sorted: boolean): number {
  const n = x.length;
  if (!n) return -1;
  if (sorted) {
    const i = lowerBound(x, v);
    if (i <= 0) return 0;
    if (i >= n) return n - 1;
    return v - x[i - 1] <= x[i] - v ? i - 1 : i;
  }
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(x[i] - v);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** A cursor's reading on a plot: the nearest sample's x and y. With no data, the cursor's own x and y NaN. */
export function readCursor(series: Series[], plot: number, x: number): CursorReading {
  const s = series[Math.max(0, Math.min(series.length - 1, plot))];
  if (!s) return { x, y: NaN };
  const i = nearestIndex(s.x, x, s.sortedX);
  if (i < 0) return { x, y: NaN };
  return { x: s.x[i], y: s.y[i] };
}

/** Cursor 2 minus cursor 1. */
export function cursorDelta(a: CursorReading, b: CursorReading): { dx: number; dy: number } {
  return { dx: b.x - a.x, dy: b.y - a.y };
}

/** Two cursors at a third and two thirds of the x range (geometric thirds on a log axis). */
export function defaultCursors(xr: Range, log: boolean): CursorProps[] {
  if (log && xr.min > 0) {
    const a = Math.log10(xr.min);
    const b = Math.log10(xr.max);
    return [{ x: 10 ** (a + (b - a) / 3) }, { x: 10 ** (a + (2 * (b - a)) / 3) }];
  }
  const s = xr.max - xr.min;
  return [{ x: xr.min + s / 3 }, { x: xr.min + (2 * s) / 3 }];
}

/** The cursor whose pixel x is within `tol` of px (the nearest one), or -1. */
export function hitCursor(cursorPx: number[], px: number, tol = 6): number {
  let best = -1;
  let bestD = tol;
  cursorPx.forEach((c, i) => {
    const d = Math.abs(c - px);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** A dragged cursor's x, kept inside the x range shown. */
export function clampToRange(x: number, xr: Range): number {
  return Math.min(xr.max, Math.max(xr.min, x));
}

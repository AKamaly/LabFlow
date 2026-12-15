import { describe, expect, it } from 'vitest';
import { clampToRange, cursorDelta, defaultCursors, hitCursor, nearestIndex, readCursor } from './cursor';
import { graphSeries } from './plots';

describe('cursor math', () => {
  it('finds the nearest sample by binary search on a sorted x, and by scan on an XY plot', () => {
    expect(nearestIndex([0, 1, 2, 3], 1.4, true)).toBe(1);
    expect(nearestIndex([0, 1, 2, 3], 1.6, true)).toBe(2);
    expect(nearestIndex([0, 1, 2, 3], -5, true)).toBe(0);
    expect(nearestIndex([0, 1, 2, 3], 99, true)).toBe(3);
    expect(nearestIndex([5, 0, 9], 8, false)).toBe(2);
    expect(nearestIndex([], 1, true)).toBe(-1);
  });
  it('reads the snapped x and y of plot 1, and the delta between two cursors', () => {
    const s = graphSeries('graph', [[0, 10, 20, 30], [5, 5, 5, 5]]);
    const a = readCursor(s, 0, 0.8);
    const b = readCursor(s, 0, 2.9);
    expect(a).toEqual({ x: 1, y: 10 });
    expect(b).toEqual({ x: 3, y: 30 });
    expect(cursorDelta(a, b)).toEqual({ dx: 2, dy: 20 });
    expect(readCursor(s, 1, 2)).toEqual({ x: 2, y: 5 });
    expect(readCursor([], 0, 4)).toEqual({ x: 4, y: NaN });
  });
  it('places two cursors at thirds of the x range (geometric on a log axis)', () => {
    expect(defaultCursors({ min: 0, max: 9 }, false)).toEqual([{ x: 3 }, { x: 6 }]);
    const [a, b] = defaultCursors({ min: 1, max: 1000 }, true);
    expect(a.x).toBeCloseTo(10);
    expect(b.x).toBeCloseTo(100);
  });
  it('grabs the nearest cursor within the tolerance, and keeps a dragged one in range', () => {
    expect(hitCursor([100, 104], 103)).toBe(1);
    expect(hitCursor([100, 200], 150)).toBe(-1);
    expect(clampToRange(12, { min: 0, max: 10 })).toBe(10);
    expect(clampToRange(-1, { min: 0, max: 10 })).toBe(0);
  });
});

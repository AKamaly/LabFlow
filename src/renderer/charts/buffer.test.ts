import { describe, expect, it } from 'vitest';
import { ChartBuffer, ColumnBuffer, chartFrame, chartPoints } from './buffer';

function filled(cap: number, n: number, plots = 1): ChartBuffer {
  const b = new ChartBuffer(cap);
  for (let i = 0; i < n; i++) b.push({ x: i, ys: Array.from({ length: plots }, (_, p) => i * 10 + p) });
  return b;
}

describe('chartPoints', () => {
  it('spreads a batch of points over the time since the last write, so they do not stack', () => {
    const pts = chartPoints({ append: [1, 2, 3, 4] }, { nowSec: 2, prevSec: 1 });
    expect(pts.map((p) => p.x)).toEqual([1.25, 1.5, 1.75, 2]);
    expect(pts.map((p) => p.ys)).toEqual([[1], [2], [3], [4]]);
  });
  it('one point per plot for an f64 array, and one per sample for a waveform', () => {
    expect(chartPoints([1, 10], { nowSec: 3 })).toEqual([{ x: 3, ys: [1, 10] }]);
    expect(chartPoints({ t0: 5000, dt: 0.5, y: [1, 2] }, { runStartMs: 4000 })).toEqual([{ x: 1, ys: [1] }, { x: 1.5, ys: [2] }]);
  });
  it('without times, counts on from the last point; junk adds nothing', () => {
    expect(chartPoints({ append: [7, 8] }, { lastX: 4 }).map((p) => p.x)).toEqual([5, 6]);
    expect(chartPoints('oops')).toEqual([]);
  });
});

describe('ChartBuffer', () => {
  it('keeps the newest `capacity` points of 1500, in order, with O(1) writes', () => {
    const b = filled(1024, 1500);
    const { x, ys } = b.toArrays();
    expect(x).toHaveLength(1024);
    expect(x[0]).toBe(476);
    expect(ys[0][1023]).toBe(14990);
    expect(b.total).toBe(1500);
  });
  it('adds plots as they appear, earlier points NaN for them', () => {
    const b = new ChartBuffer(8);
    b.push({ x: 0, ys: [1] });
    b.push({ x: 1, ys: [2, 20] });
    expect(b.toArrays().ys).toEqual([[1, 2], [NaN, 20]]);
  });
  it('resizes keeping the newest points', () => {
    const b = filled(10, 10);
    b.resize(4);
    expect(b.toArrays().x).toEqual([6, 7, 8, 9]);
    b.resize(6);
    b.push({ x: 10, ys: [100] });
    expect(b.toArrays().x).toEqual([6, 7, 8, 9, 10]);
  });
  it('a million points fit and the cap holds', () => {
    const b = new ChartBuffer(1000);
    for (let i = 0; i < 1_000_000; i++) b.push({ x: i, ys: [i] });
    expect(b.count).toBe(1000);
    expect(b.lastX()).toBe(999_999);
  });
});

describe('chartFrame (update modes)', () => {
  it('strip shows every kept point at its own x, with the x range from the data', () => {
    const f = chartFrame(filled(4, 6), 'strip');
    expect(f.xRange).toBeNull();
    expect(f.series[0].x).toEqual([2, 3, 4, 5]);
  });
  it('scope shows only the current page, from the left edge, on a fixed x range', () => {
    const f = chartFrame(filled(4, 6), 'scope');   // pages: [0..3], [4, 5]
    expect(f.series[0].x).toEqual([0, 1]);
    expect(f.series[0].y).toEqual([40, 50]);
    expect(f.xRange).toEqual({ min: 0, max: 3 });
    expect(chartFrame(filled(4, 8), 'scope').series[0].y).toEqual([40, 50, 60, 70]);   // a full page shows whole
  });
  it('sweep shows the new page, then a gap at the sweep line, then the rest of the old page', () => {
    const f = chartFrame(filled(4, 6), 'sweep');
    expect(f.series[0].y).toEqual([40, 50, NaN, 20, 30]);
    expect(f.series[0].x).toEqual([0, 1, 1.5, 2, 3]);
    expect(f.sweepAt).toBe(2);
  });
});

describe('ColumnBuffer (intensity chart)', () => {
  it('adds a column per array, several for a 2D array, and keeps the newest', () => {
    const c = new ColumnBuffer(3);
    c.push([1, 2]);
    c.push({ append: [[3, 4], [[5, 6], [7, 8]]] });
    expect(c.matrix()).toEqual([[3, 4], [5, 6], [7, 8]]);
    c.resize(1);
    expect(c.matrix()).toEqual([[7, 8]]);
  });
});

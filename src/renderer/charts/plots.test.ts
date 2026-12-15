import { describe, expect, it } from 'vitest';
import { decimate, graphSeries, plotStyle, seriesXRange, visibleYRange } from './plots';

const plain = (s: { x: ArrayLike<number>; y: ArrayLike<number> }) => ({ x: Array.from(s.x), y: Array.from(s.y) });

describe('graphSeries (multi-plot data mapping)', () => {
  it('maps a 2D array to one plot per row, each against its index', () => {
    const s = graphSeries('graph', [[1, 2, 3], [4, 5]]);
    expect(s.map(plain)).toEqual([{ x: [0, 1, 2], y: [1, 2, 3] }, { x: [0, 1], y: [4, 5] }]);
    expect(s.every((p) => p.sortedX)).toBe(true);
  });
  it('maps an array of waveforms to plots on their own time base, from the first t0', () => {
    const s = graphSeries('graph', [{ t0: 1000, dt: 0.5, y: [1, 2] }, { t0: 2000, dt: 0.25, y: [3, 4, 5] }]);
    expect(s.map(plain)).toEqual([{ x: [0, 0.5], y: [1, 2] }, { x: [1, 1.25, 1.5], y: [3, 4, 5] }]);
  });
  it('plots one array and one waveform as one plot; Booleans as 0 and 1', () => {
    expect(graphSeries('graph', [true, false]).map(plain)).toEqual([{ x: [0, 1], y: [1, 0] }]);
    expect(graphSeries('graph', { t0: 0, dt: 2, y: [7, 8] }).map(plain)).toEqual([{ x: [0, 2], y: [7, 8] }]);
  });
  it('maps XY graphs: one {x, y}, an array of them, or {x: 2D, y: 2D}', () => {
    expect(graphSeries('xyGraph', { x: [1, 0], y: [2, 3] }).map(plain)).toEqual([{ x: [1, 0], y: [2, 3] }]);
    expect(graphSeries('xyGraph', { x: [1, 0], y: [2, 3] })[0].sortedX).toBe(false);
    const many = graphSeries('xyGraph', [{ x: [0, 1], y: [0, 1] }, { x: [0, 1, 2], y: [5, 6] }]);
    expect(many.map(plain)).toEqual([{ x: [0, 1], y: [0, 1] }, { x: [0, 1], y: [5, 6] }]);   // trimmed to the shorter
    expect(graphSeries('xyGraph', { x: [[0, 1], [2, 3]], y: [[4, 5], [6, 7]] }).map(plain))
      .toEqual([{ x: [0, 1], y: [4, 5] }, { x: [2, 3], y: [6, 7] }]);
  });
  it('draws nothing for junk', () => {
    expect(graphSeries('graph', 'oops')).toEqual([]);
    expect(graphSeries('graph', [])).toEqual([]);
    expect(graphSeries('xyGraph', [1, 2])).toEqual([]);
  });
});

describe('plotStyle', () => {
  it('takes the item name and colour, else a default name and the palette colour (cycling)', () => {
    const pal = ['a', 'b'];
    const name = (i: number) => `P${i}`;
    expect(plotStyle(0, [{ name: 'Vout', color: 'red' }], pal, name)).toEqual({ name: 'Vout', color: 'red' });
    expect(plotStyle(1, [{ name: 'Vout' }], pal, name)).toEqual({ name: 'P1', color: 'b' });
    expect(plotStyle(2, [], pal, name)).toEqual({ name: 'P2', color: 'a' });
    expect(plotStyle(0, [{ name: '  ' }], pal, name).name).toBe('P0');
  });
});

describe('ranges over plots', () => {
  it('x range is the union; y range only counts points inside the x range', () => {
    const s = graphSeries('graph', [[1, 9, 3, 4], [0, 2]]);
    expect(seriesXRange(s)).toEqual({ min: 0, max: 3 });
    expect(visibleYRange(s, { min: 2, max: 3 }, false)).toEqual({ min: 3, max: 4 });
    expect(visibleYRange(s, null, true)).toEqual({ min: 1, max: 9 });
  });
});

describe('decimate', () => {
  it('keeps short plots whole', () => {
    const s = { x: [0, 1, 2], y: [1, 2, 3], sortedX: true };
    expect(decimate(s, { min: 0, max: 2 }, 100)).toEqual({ x: [0, 1, 2], y: [1, 2, 3] });
  });
  it('keeps at most four points per pixel column and every peak', () => {
    const n = 100_000;
    const x = Array.from({ length: n }, (_, i) => i);
    const y = x.map((i) => (i === 54_321 ? 1000 : i === 12_345 ? -1000 : Math.sin(i / 100)));
    const d = decimate({ x, y, sortedX: true }, { min: 0, max: n - 1 }, 200);
    expect(d.x.length).toBeLessThanOrEqual(200 * 4 + 8);
    expect(Math.max(...d.y)).toBe(1000);
    expect(Math.min(...d.y)).toBe(-1000);
    expect(d.x).toEqual([...d.x].sort((a, b) => a - b));
  });
  it('keeps gaps as gaps', () => {
    const n = 4000;
    const x = Array.from({ length: n }, (_, i) => i);
    const y = x.map((i) => (i >= 2000 && i < 2100 ? NaN : 1));
    const d = decimate({ x, y, sortedX: true }, { min: 0, max: n - 1 }, 100);
    expect(d.y.filter((v) => Number.isNaN(v))).toHaveLength(1);
  });
});

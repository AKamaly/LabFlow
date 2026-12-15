// Multi-plot data mapping: what a graph or XY graph draws for a value, plot names and colours, and the min/max
// decimation that keeps drawing cheap when a plot has more points than pixels. Pure, no DOM.
import type { PlotProps } from '../../shared/charts';
import type { Range } from './scale';

/** One plot: y against x. `sortedX` is true when x never decreases (lets cursors and decimation use a search). */
export interface Series { x: ArrayLike<number>; y: ArrayLike<number>; sortedX: boolean }

interface WaveformLike { t0: number; dt: number; y: number[] }

export function isWaveform(v: unknown): v is WaveformLike {
  if (typeof v !== 'object' || v === null) return false;
  const w = v as Record<string, unknown>;
  return typeof w['t0'] === 'number' && typeof w['dt'] === 'number' && Array.isArray(w['y']);
}

const isNum = (v: unknown): v is number => typeof v === 'number';
const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.every(isNum);
/** Booleans plot as 0 and 1. */
const toNums = (v: unknown[]): number[] => v.map((n) => (typeof n === 'boolean' ? (n ? 1 : 0) : Number(n)));
const isPlotRow = (v: unknown): v is unknown[] => Array.isArray(v) && v.every((n) => isNum(n) || typeof n === 'boolean');

function indexX(n: number): number[] {
  return Array.from({ length: n }, (_, k) => k);
}

export function isSorted(x: ArrayLike<number>): boolean {
  for (let i = 1; i < x.length; i++) if (x[i] < x[i - 1]) return false;
  return true;
}

function xyPair(v: unknown): Series | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (!isPlotRow(r['x']) || !isPlotRow(r['y'])) return null;
  const x = toNums(r['x']);
  const y = toNums(r['y']);
  const n = Math.min(x.length, y.length);
  const xs = x.slice(0, n);
  return { x: xs, y: y.slice(0, n), sortedX: isSorted(xs) };
}

/**
 * The plots a graph or XY graph draws for its value.
 * - graph: an array (one plot against its index), a 2D array (one plot per row), a waveform (against time from
 *   its t0), or an array of waveforms (each against its own time, measured from the first one's t0).
 * - xyGraph: a record {x, y} (one plot), an array of them (one plot each), or {x: 2D, y: 2D} (row pairs).
 * Anything else draws nothing.
 */
export function graphSeries(kind: 'graph' | 'xyGraph', value: unknown): Series[] {
  if (kind === 'xyGraph') {
    const one = xyPair(value);
    if (one) return [one];
    if (Array.isArray(value)) return value.map(xyPair).filter((s): s is Series => !!s);
    if (typeof value === 'object' && value !== null) {
      const r = value as Record<string, unknown>;
      const xs = r['x'];
      const ys = r['y'];
      if (Array.isArray(xs) && Array.isArray(ys) && xs.every(Array.isArray) && ys.every(Array.isArray)) {
        return ys.map((y, i) => xyPair({ x: xs[Math.min(i, xs.length - 1)], y })).filter((s): s is Series => !!s);
      }
    }
    return [];
  }
  if (isWaveform(value)) return [{ x: value.y.map((_, k) => k * value.dt), y: toNums(value.y), sortedX: value.dt >= 0 }];
  if (isPlotRow(value) && value.length) return [{ x: indexX(value.length), y: toNums(value), sortedX: true }];
  if (Array.isArray(value) && value.length && value.every(isWaveform)) {
    const wfs = value as WaveformLike[];
    const t0 = wfs[0].t0;
    return wfs.map((w) => {
      const off = (w.t0 - t0) / 1000;
      return { x: w.y.map((_, k) => off + k * w.dt), y: toNums(w.y), sortedX: w.dt >= 0 };
    });
  }
  if (Array.isArray(value) && value.length && value.every(isPlotRow)) {
    return (value as unknown[][]).map((r) => ({ x: indexX(r.length), y: toNums(r), sortedX: true }));
  }
  return [];
}

/** The theme palette's CSS custom properties, in order (charts.css defines them from the theme tokens). */
export const PALETTE_VARS = ['--plot-1', '--plot-2', '--plot-3', '--plot-4', '--plot-5', '--plot-6', '--plot-7', '--plot-8'] as const;

export interface PlotStyle { name: string; color: string }

/** Name and colour of plot i: the item's own when set, else `defaultName(i)` and the palette colour i (cycling). */
export function plotStyle(i: number, plots: PlotProps[], palette: string[], defaultName: (i: number) => string): PlotStyle {
  const own = plots[i] ?? {};
  return {
    name: own.name && own.name.trim() ? own.name : defaultName(i),
    color: own.color ?? (palette.length ? palette[i % palette.length] : 'currentColor'),
  };
}

/** The x range plots cover: the union of every plot's finite x. */
export function seriesXRange(series: Series[]): Range | null {
  let min = Infinity;
  let max = -Infinity;
  for (const s of series) {
    if (s.sortedX && s.x.length) {
      for (let i = 0; i < s.x.length; i++) if (Number.isFinite(s.x[i])) { min = Math.min(min, s.x[i]); break; }
      for (let i = s.x.length - 1; i >= 0; i--) if (Number.isFinite(s.x[i])) { max = Math.max(max, s.x[i]); break; }
    } else {
      for (let i = 0; i < s.x.length; i++) {
        const v = s.x[i];
        if (Number.isFinite(v)) {
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
    }
  }
  return min <= max ? { min, max } : null;
}

/** First index with x >= v in a sorted x (x.length when none). */
export function lowerBound(x: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = x.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (x[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The y range of the points inside an x range (all points when the x is unsorted), for autoscaling y. */
export function visibleYRange(series: Series[], xr: Range | null, positiveOnly: boolean): Range | null {
  let min = Infinity;
  let max = -Infinity;
  for (const s of series) {
    let a = 0;
    let b = s.y.length;
    if (xr && s.sortedX) {
      a = lowerBound(s.x, xr.min);
      b = Math.min(s.y.length, lowerBound(s.x, xr.max + Number.EPSILON * Math.abs(xr.max)) + 1);
    }
    for (let i = a; i < b; i++) {
      const v = s.y[i];
      if (!Number.isFinite(v) || (positiveOnly && v <= 0)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  return min <= max ? { min, max } : null;
}

/**
 * Points to draw for a sorted plot shown over `xr` across `pixels` columns. With more than four points per column it
 * keeps, per column, the first, min, max and last point, so peaks survive and drawing costs O(pixels). NaN gaps stay.
 * Unsorted plots (XY) and short plots come back whole.
 */
export function decimate(s: Series, xr: Range, pixels: number): { x: number[]; y: number[] } {
  const n = s.y.length;
  const cols = Math.max(1, Math.floor(pixels));
  if (!s.sortedX || n <= cols * 4) return { x: Array.from(s.x), y: Array.from(s.y) };
  const a = Math.max(0, lowerBound(s.x, xr.min) - 1);
  const b = Math.min(n, lowerBound(s.x, xr.max) + 1);
  const span = xr.max - xr.min || 1;
  const x: number[] = [];
  const y: number[] = [];
  let col = -1;
  let first = -1;
  let last = -1;
  let lo = -1;
  let hi = -1;
  let gap = false;
  const flush = () => {
    if (first < 0) return;
    const idx = [first, lo, hi, last].filter((v, i, arr) => arr.indexOf(v) === i).sort((p, q) => p - q);
    for (const i of idx) {
      x.push(s.x[i]);
      y.push(s.y[i]);
    }
    first = -1;
  };
  for (let i = a; i < b; i++) {
    const yi = s.y[i];
    if (!Number.isFinite(yi)) {
      if (!gap) {
        flush();
        x.push(s.x[i]);
        y.push(NaN);
        gap = true;
      }
      continue;
    }
    gap = false;
    const c = Math.floor(((s.x[i] - xr.min) / span) * cols);
    if (c !== col) {
      flush();
      col = c;
    }
    if (first < 0) {
      first = last = lo = hi = i;
    } else {
      last = i;
      if (yi < s.y[lo]) lo = i;
      if (yi > s.y[hi]) hi = i;
    }
  }
  flush();
  return { x, y };
}

// The history a chart keeps: a fixed-size ring per plot (O(points written) per write, never O(history)), what
// each write adds, and what the chart shows in its update mode (strip, scope or sweep). Pure, no DOM.
import type { UpdateMode } from '../../shared/charts';
import { isWaveform, type Series } from './plots';
import type { Range } from './scale';

/** Points of one write: x and one y per plot. */
export interface ChartPoint { x: number; ys: number[] }

export interface IngestOptions {
  /** Seconds since the run started, for numbers and f64[] points. Default: one after the last point. */
  nowSec?: number;
  /** Seconds of the previous write, so a batch of points written together spreads evenly up to `nowSec`. */
  prevSec?: number;
  /** Run start, ms since epoch. A waveform's t0 is measured from it. Default 0. */
  runStartMs?: number;
  /** The x of the last point already kept, for the default spacing. */
  lastX?: number;
}

const toNum = (v: unknown): number => (typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'number' ? v : NaN);

/**
 * The points one engine write adds to a chart: a number (one point), an f64[] (one point per plot), a waveform (all
 * its samples at t0 + k*dt), or the engine's batch { append: [...] } of any of those. A batch of N plain points
 * written within one 16 ms flush spreads over the time since the previous write, so they do not stack on one x.
 */
export function chartPoints(incoming: unknown, opts: IngestOptions = {}): ChartPoint[] {
  const items = incoming && typeof incoming === 'object' && Array.isArray((incoming as { append?: unknown }).append)
    ? (incoming as { append: unknown[] }).append : [incoming];
  const plain = items.filter((v) => !isWaveform(v)).length;
  const out: ChartPoint[] = [];
  let last = opts.lastX;
  let k = 0;
  const next = (): number => {
    k++;
    if (opts.nowSec === undefined) return last === undefined ? 0 : last + 1;
    if (opts.prevSec === undefined || plain <= 1 || !(opts.nowSec > opts.prevSec)) return opts.nowSec;
    return opts.prevSec + ((opts.nowSec - opts.prevSec) * k) / plain;
  };
  for (const v of items) {
    if (typeof v === 'number' || typeof v === 'boolean') {
      const x = next();
      out.push({ x, ys: [toNum(v)] });
      last = x;
    } else if (Array.isArray(v) && v.every((n) => typeof n === 'number' || typeof n === 'boolean')) {
      const x = next();
      out.push({ x, ys: v.map(toNum) });
      last = x;
    } else if (isWaveform(v)) {
      const t0 = (v.t0 - (opts.runStartMs ?? 0)) / 1000;
      v.y.forEach((y, i) => out.push({ x: t0 + i * v.dt, ys: [toNum(y)] }));
      if (v.y.length) last = t0 + (v.y.length - 1) * v.dt;
    }
  }
  return out;
}

/** A chart's kept points. Capacity is the history length; the oldest point drops when a new one comes. */
export class ChartBuffer {
  private cap: number;
  private xs: Float64Array;
  private ys: Float64Array[] = [];
  private start = 0;
  /** Points kept now. */
  count = 0;
  /** Points written since the last clear (scope and sweep pages count from it). */
  total = 0;
  /** Typical x spacing, for scope and sweep's fixed x axis. */
  dx = 1;

  constructor(capacity: number) {
    this.cap = Math.max(1, Math.floor(capacity));
    this.xs = new Float64Array(this.cap);
  }

  get capacity(): number {
    return this.cap;
  }

  get plots(): number {
    return this.ys.length;
  }

  clear(): void {
    this.start = 0;
    this.count = 0;
    this.total = 0;
  }

  /** The x of the newest point, or undefined. */
  lastX(): number | undefined {
    return this.count ? this.xs[(this.start + this.count - 1) % this.cap] : undefined;
  }

  push(p: ChartPoint): void {
    while (this.ys.length < p.ys.length) this.ys.push(new Float64Array(this.cap).fill(NaN));
    const prev = this.lastX();
    const at = (this.start + this.count) % this.cap;
    this.xs[at] = p.x;
    for (let j = 0; j < this.ys.length; j++) this.ys[j][at] = j < p.ys.length ? p.ys[j] : NaN;
    if (this.count < this.cap) this.count++;
    else this.start = (this.start + 1) % this.cap;
    this.total++;
    if (prev !== undefined && p.x > prev) {
      const d = p.x - prev;
      this.dx = this.total <= 2 ? d : this.dx * 0.9 + d * 0.1;
    }
  }

  /** Change the history length, keeping the newest points. */
  resize(capacity: number): void {
    const cap = Math.max(1, Math.floor(capacity));
    if (cap === this.cap) return;
    const { x, ys } = this.toArrays();
    const keep = Math.min(x.length, cap);
    const total = this.total;
    this.cap = cap;
    this.xs = new Float64Array(cap);
    const plots = this.ys.length;
    this.ys = Array.from({ length: plots }, () => new Float64Array(cap).fill(NaN));
    this.start = 0;
    this.count = 0;
    for (let i = x.length - keep; i < x.length; i++) this.push({ x: x[i], ys: ys.map((r) => r[i]) });
    this.total = total;
  }

  /** The kept points, oldest first. */
  toArrays(): { x: number[]; ys: number[][] } {
    const x: number[] = new Array(this.count);
    const ys: number[][] = this.ys.map(() => new Array<number>(this.count));
    for (let i = 0; i < this.count; i++) {
      const at = (this.start + i) % this.cap;
      x[i] = this.xs[at];
      for (let j = 0; j < this.ys.length; j++) ys[j][i] = this.ys[j][at];
    }
    return { x, ys };
  }
}

/** What a chart shows: its plots, a fixed x range for scope and sweep (null: from the data), the sweep line's x. */
export interface ChartFrame { series: Series[]; xRange: Range | null; sweepAt: number | null }

/**
 * The chart's view in its update mode.
 * - strip: every kept point at its own x; the newest at the right, scrolling.
 * - scope: the current page of `history` points from the left edge; a full page starts a new, empty one.
 * - sweep: like scope, but the last page stays to the right of a sweep line and is overwritten as new points come.
 * Scope and sweep plot point k of a page at k * dx (dx: the typical spacing), so the x axis is time into the page.
 */
export function chartFrame(buf: ChartBuffer, mode: UpdateMode): ChartFrame {
  const { x, ys } = buf.toArrays();
  if (mode === 'strip' || buf.total === 0) {
    return { series: ys.map((y) => ({ x, y, sortedX: true })), xRange: null, sweepAt: null };
  }
  const H = buf.capacity;
  const n = x.length;
  const dx = buf.dx > 0 ? buf.dx : 1;
  const inPage = buf.total % H === 0 ? H : buf.total % H;   // points in the current page
  const xRange: Range = { min: 0, max: Math.max(dx, (H - 1) * dx) };
  // Kept point i has global index total - n + i, and page slot (global index) % H.
  const slotOf = (i: number) => (buf.total - n + i) % H;
  const curFrom = n - Math.min(n, inPage);
  if (mode === 'scope') {
    const px: number[] = [];
    for (let i = curFrom; i < n; i++) px.push(slotOf(i) * dx);
    return { series: ys.map((y) => ({ x: px, y: y.slice(curFrom), sortedX: true })), xRange, sweepAt: null };
  }
  // sweep: current page (slots 0..inPage-1), a gap, then what is left of the last page (slots inPage..H-1).
  const px: number[] = [];
  const order: number[] = [];
  for (let i = curFrom; i < n; i++) {
    px.push(slotOf(i) * dx);
    order.push(i);
  }
  const old: number[] = [];
  for (let i = 0; i < curFrom; i++) if (slotOf(i) >= inPage) old.push(i);
  if (old.length && inPage < H) {
    px.push((slotOf(old[0]) - 0.5) * dx);
    order.push(-1);   // NaN gap at the sweep line
    for (const i of old) {
      px.push(slotOf(i) * dx);
      order.push(i);
    }
  }
  const series = ys.map((y) => ({ x: px, y: order.map((i) => (i < 0 ? NaN : y[i])), sortedX: true }));
  return { series, xRange, sweepAt: inPage < H ? Math.min(inPage, H - 1) * dx : null };
}

/** An intensity chart's kept columns (each write adds one column per f64[], or several for a 2D array). */
export class ColumnBuffer {
  private cols: number[][] = [];
  constructor(public capacity: number) {}

  clear(): void {
    this.cols = [];
  }

  resize(capacity: number): void {
    this.capacity = Math.max(1, Math.floor(capacity));
    if (this.cols.length > this.capacity) this.cols = this.cols.slice(this.cols.length - this.capacity);
  }

  /** Adds the columns of one write (an f64[], a 2D array, or the engine's { append } batch of those). */
  push(incoming: unknown): void {
    const items = incoming && typeof incoming === 'object' && Array.isArray((incoming as { append?: unknown }).append)
      ? (incoming as { append: unknown[] }).append : [incoming];
    for (const v of items) {
      if (!Array.isArray(v)) continue;
      if (v.every((n) => typeof n === 'number')) this.cols.push(v.slice() as number[]);
      else if (v.every((r) => Array.isArray(r))) for (const r of v as unknown[][]) this.cols.push(r.map(Number));
    }
    if (this.cols.length > this.capacity) this.cols.splice(0, this.cols.length - this.capacity);
  }

  matrix(): number[][] {
    return this.cols;
  }
}

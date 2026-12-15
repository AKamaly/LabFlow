// Draws a graph value as a PNG for reports, in the engine, with no window: axes, grid, tick numbers and one line
// per series. The values come straight from the run; nothing is resampled except where two points share a pixel.
// Shapes (the same ones the panel's graph and XY graph show):
//   a list of numbers, a list of lists of numbers, a waveform { t0, dt, y }, a list of waveforms,
//   an XY record { x, y } (lists of numbers), or a list of XY records.
import { encodePng } from '../image/codec';

export interface Series { x: number[]; y: number[] }

const isNums = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === 'number');
const isWave = (v: unknown): v is { t0?: number; dt: number; y: number[] } =>
  !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { dt?: unknown }).dt === 'number' && isNums((v as { y?: unknown }).y);
const isXY = (v: unknown): v is { x: number[]; y: number[] } =>
  !!v && typeof v === 'object' && !Array.isArray(v) && isNums((v as { x?: unknown }).x) && isNums((v as { y?: unknown }).y);

/** The series a graph value holds, or null when it is not a shape a graph can show. */
export function graphSeries(v: unknown): Series[] | null {
  const index = (y: number[]) => ({ x: y.map((_, k) => k), y });
  if (isNums(v)) return [index(v)];
  if (isWave(v)) return [{ x: v.y.map((_, k) => k * v.dt), y: v.y }];
  if (isXY(v)) return [{ x: v.x.slice(0, Math.min(v.x.length, v.y.length)), y: v.y.slice(0, Math.min(v.x.length, v.y.length)) }];
  if (Array.isArray(v) && v.length) {
    if (v.every(isNums)) return (v as number[][]).map(index);
    if (v.every(isWave)) return (v as { dt: number; y: number[] }[]).map((w) => ({ x: w.y.map((_, k) => k * w.dt), y: w.y }));
    if (v.every(isXY)) return v.flatMap((r) => graphSeries(r) ?? []);
  }
  return null;
}

// Series colours, chosen to stay apart on white and for common colour-vision differences.
const PALETTE: [number, number, number][] = [[0x1f, 0x5f, 0xbf], [0xd9, 0x5f, 0x02], [0x1b, 0x9e, 0x77], [0xb2, 0x22, 0x8a], [0x66, 0x66, 0x66], [0x8c, 0x6d, 0x00]];

// A 5 by 7 pixel font for tick numbers, drawn for LabFlow. Each row is 5 bits, left to right.
const GLYPHS: Record<string, number[]> = {
  '0': [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
  '1': [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  '2': [0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111],
  '3': [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
  '4': [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  '5': [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  '6': [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
  '7': [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  '8': [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  '9': [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
  '.': [0, 0, 0, 0, 0, 0b01100, 0b01100],
  '-': [0, 0, 0, 0b11111, 0, 0, 0],
  '+': [0, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0],
  'e': [0, 0, 0b01110, 0b10001, 0b11111, 0b10000, 0b01110],
};

class Canvas {
  readonly data: Uint8Array;
  constructor(readonly w: number, readonly h: number) {
    this.data = new Uint8Array(w * h * 3).fill(255);
  }
  px(x: number, y: number, c: [number, number, number]): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.data[i] = c[0]; this.data[i + 1] = c[1]; this.data[i + 2] = c[2];
  }
  rect(x0: number, y0: number, w: number, h: number, c: [number, number, number]): void {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.px(x, y, c);
  }
  /** A line `thick` pixels wide, kept inside the clip box. */
  line(x0: number, y0: number, x1: number, y1: number, c: [number, number, number], thick: number, clip: Box): void {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    const half = Math.floor(thick / 2);
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(x0 + ((x1 - x0) * s) / steps);
      const y = Math.round(y0 + ((y1 - y0) * s) / steps);
      for (let dy = -half; dy < thick - half; dy++) {
        for (let dx = -half; dx < thick - half; dx++) {
          const px = x + dx, py = y + dy;
          if (px >= clip.x && px < clip.x + clip.w && py >= clip.y && py < clip.y + clip.h) this.px(px, py, c);
        }
      }
    }
  }
  text(s: string, x: number, y: number, scale: number, c: [number, number, number]): void {
    let cx = x;
    for (const ch of s) {
      const g = GLYPHS[ch];
      if (g) for (let r = 0; r < 7; r++) for (let b = 0; b < 5; b++) if (g[r] & (1 << (4 - b))) this.rect(cx + b * scale, y + r * scale, scale, scale, c);
      cx += 6 * scale;
    }
  }
}

interface Box { x: number; y: number; w: number; h: number }

/**
 * About five round steps (1, 2 or 5 times a power of ten) covering [lo, hi]: the first tick is at or below lo and
 * the last at or above hi, so the axis ends on a labelled tick.
 */
export function niceTicks(lo: number, hi: number, target = 5): { step: number; ticks: number[] } {
  if (!(hi > lo)) { const d = Math.abs(lo) || 1; lo -= d / 2; hi += d / 2; }
  const raw = (hi - lo) / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw * (1 - 1e-9)) ?? 10 * p;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const ticks: number[] = [];
  for (let k = first; k <= last; k++) {
    const v = Number((k * step).toPrecision(12));
    ticks.push(v === 0 ? 0 : v);
  }
  return { step, ticks };
}

export function tickText(v: number, step: number): string {
  if (v !== 0 && (Math.abs(v) >= 1e6 || Math.abs(step) < 1e-4)) {
    const [m, e] = v.toExponential(2).split('e');
    return `${m.replace(/\.?0+$/, '')}e${e}`;
  }
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return v.toFixed(Math.min(decimals, 10));
}

export interface PlotOptions { width?: number; height?: number }

/** Renders the series as a PNG. Throws when there is nothing to draw. */
export function renderGraphPng(series: Series[], opts: PlotOptions = {}): { png: Uint8Array; width: number; height: number } {
  const W = Math.round(Math.min(2000, Math.max(160, opts.width ?? 640)));
  const H = Math.round(Math.min(2000, Math.max(120, opts.height ?? 360)));
  // Bounds by loop: a spread of a long list would overflow the call stack.
  let xlo = Infinity, xhi = -Infinity, ylo = Infinity, yhi = -Infinity;
  for (const s of series) {
    for (let k = 0; k < s.x.length; k++) {
      const x = s.x[k], y = s.y[k];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < xlo) xlo = x;
      if (x > xhi) xhi = x;
      if (y < ylo) ylo = y;
      if (y > yhi) yhi = y;
    }
  }
  if (xlo === Infinity) throw new Error('The graph has no finite values to draw.');
  const xt = niceTicks(xlo, xhi);
  const yt = niceTicks(ylo, yhi);
  xlo = xt.ticks[0]; xhi = xt.ticks[xt.ticks.length - 1];
  ylo = yt.ticks[0]; yhi = yt.ticks[yt.ticks.length - 1];
  if (xhi === xlo) { xlo -= 0.5; xhi += 0.5; }
  if (yhi === ylo) { ylo -= 0.5; yhi += 0.5; }
  const scale = H >= 240 && W >= 320 ? 2 : 1;
  const labels = yt.ticks.map((v) => tickText(v, yt.step));
  const left = 10 + Math.max(...labels.map((l) => l.length)) * 6 * scale;
  const legend = series.length > 1 ? 8 + 9 * scale : 0;
  const right = 8 + Math.ceil((tickText(xhi, xt.step).length * 6 * scale) / 2);
  const box: Box = { x: left, y: 10 + Math.max(legend, 4 * scale), w: W - left - right, h: H - 10 - Math.max(legend, 4 * scale) - (16 + 7 * scale) };
  const c = new Canvas(W, H);
  const GRID: [number, number, number] = [0xe3, 0xe6, 0xea];
  const AXIS: [number, number, number] = [0x55, 0x5d, 0x66];
  const INK: [number, number, number] = [0x33, 0x3a, 0x42];
  const sx = (x: number) => box.x + ((x - xlo) / (xhi - xlo)) * (box.w - 1);
  const sy = (y: number) => box.y + box.h - 1 - ((y - ylo) / (yhi - ylo)) * (box.h - 1);
  yt.ticks.forEach((v, k) => {
    const y = Math.round(sy(v));
    c.line(box.x, y, box.x + box.w - 1, y, GRID, 1, box);
    const t = labels[k];
    c.text(t, box.x - 6 - t.length * 6 * scale + scale, y - Math.floor((7 * scale) / 2), scale, INK);
  });
  let lastRight = -Infinity;
  for (const v of xt.ticks) {
    const x = Math.round(sx(v));
    c.line(x, box.y, x, box.y + box.h - 1, GRID, 1, box);
    const t = tickText(v, xt.step);
    const tw = t.length * 6 * scale - scale;
    const tx = Math.min(Math.max(0, x - Math.floor(tw / 2)), W - tw);
    if (tx > lastRight + 4 * scale) { c.text(t, tx, box.y + box.h + 6, scale, INK); lastRight = tx + tw; }
  }
  const all: Box = { x: 0, y: 0, w: W, h: H };
  c.line(box.x, box.y, box.x, box.y + box.h - 1, AXIS, 1, all);
  c.line(box.x, box.y + box.h - 1, box.x + box.w - 1, box.y + box.h - 1, AXIS, 1, all);
  const thick = scale === 2 ? 2 : 1;
  series.forEach((s, k) => {
    const col = PALETTE[k % PALETTE.length];
    let prev: [number, number] | null = null;
    const ok = (i: number) => i >= 0 && i < s.x.length && Number.isFinite(s.x[i]) && Number.isFinite(s.y[i]);
    for (let i = 0; i < s.x.length; i++) {
      if (!ok(i)) { prev = null; continue; }   // a gap
      const p: [number, number] = [sx(s.x[i]), sy(s.y[i])];
      if (prev) c.line(prev[0], prev[1], p[0], p[1], col, thick, box);
      else if (!ok(i + 1)) c.rect(Math.round(p[0]) - thick, Math.round(p[1]) - thick, thick * 2 + 1, thick * 2 + 1, col);   // a lone point
      prev = p;
    }
  });
  if (legend) {
    let lx = box.x;
    series.forEach((_, k) => {
      const col = PALETTE[k % PALETTE.length];
      c.rect(lx, 6, 7 * scale, 7 * scale, col);
      c.text(String(k + 1), lx + 9 * scale, 6, scale, INK);
      lx += (9 + 6 * String(k + 1).length + 8) * scale;
    });
  }
  return { png: encodePng({ w: W, h: H, channels: 3, data: c.data }), width: W, height: H };
}

// Canvas drawing for charts and graphs: axes, grid, plots, cursors, intensity images and digital lines. Everything
// a frame needs comes in a Scene, so a frame is one call (ChartView calls it once per animation frame at most).
import type { Axis } from '../../shared/charts';
import { decimate, type Series } from './plots';
import { formatTick, niceStep, ticks, transform, type Range, type Transform } from './scale';

export interface Colors { fg: string; muted: string; grid: string; border: string; panel: string; subtle: string; font: string }

export interface Area { left: number; top: number; right: number; bottom: number }

export interface AxisView { range: Range; axis: Axis; title: string }

export type Body =
  | { t: 'lines'; series: Series[]; colors: string[]; sweepAt: number | null }
  | { t: 'intensity'; image: { w: number; h: number; data: Uint8ClampedArray } | null }
  | { t: 'digital'; lines: number[][]; names: string[]; colors: string[] };

export interface Scene {
  width: number;
  height: number;
  x: AxisView;
  y: AxisView;
  body: Body;
  /** Cursor x values and their colours (lines and digital only). */
  cursors: { x: number; y: number; color: string }[];
  colors: Colors;
}

const FONT_PX = 10;

/** Plot area inside the canvas, leaving room for tick labels and axis titles. */
export function plotArea(ctx: CanvasRenderingContext2D, s: Scene): Area {
  ctx.font = `${FONT_PX}px ${s.colors.font}`;
  let yw = 0;
  if (s.body.t === 'digital') {
    for (const n of s.body.names) yw = Math.max(yw, ctx.measureText(n).width);
  } else {
    const yt = ticks(s.y.range, Math.max(2, Math.floor(s.height / 30)), s.y.axis.log);
    const step = niceStep(s.y.range.max - s.y.range.min, Math.max(2, Math.floor(s.height / 30)));
    for (const v of yt) yw = Math.max(yw, ctx.measureText(s.y.axis.log ? formatTick(v, v) : formatTick(v, step)).width);
  }
  const left = Math.ceil(yw) + 8 + (s.y.title ? FONT_PX + 6 : 0);
  const bottom = s.height - (FONT_PX + 8) - (s.x.title ? FONT_PX + 6 : 0);
  return { left: Math.min(left, s.width / 2), top: 6, right: s.width - 10, bottom: Math.max(12, bottom) };
}

export interface Drawn { area: Area; xt: Transform; yt: Transform }

/** Draws a whole frame. Returns the plot area and transforms (for cursor dragging). */
export function drawScene(ctx: CanvasRenderingContext2D, s: Scene): Drawn {
  const { colors: c } = s;
  ctx.clearRect(0, 0, s.width, s.height);
  const area = plotArea(ctx, s);
  const xt = transform(s.x.range, area.left, area.right, s.x.axis.log && s.body.t === 'lines');
  const yt = transform(s.y.range, area.bottom, area.top, s.y.axis.log && s.body.t === 'lines');
  ctx.font = `${FONT_PX}px ${c.font}`;
  ctx.lineWidth = 1;

  // Grid and ticks.
  const xCount = Math.max(2, Math.floor((area.right - area.left) / 70));
  const xLog = s.x.axis.log && s.body.t === 'lines';
  const xStep = niceStep(s.x.range.max - s.x.range.min, xCount);
  const xTicks = ticks(s.x.range, xCount, xLog);
  ctx.fillStyle = c.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const v of xTicks) {
    const px = Math.round(xt.toPx(v)) + 0.5;
    if (s.x.axis.grid) line(ctx, px, area.top, px, area.bottom, c.grid);
    line(ctx, px, area.bottom, px, area.bottom + 3, c.border);
    ctx.fillText(xLog ? formatTick(v, v) : formatTick(v, xStep), px, area.bottom + 4);
  }
  if (s.body.t === 'digital') {
    drawDigitalLabels(ctx, s.body, area, c);
  } else {
    const yCount = Math.max(2, Math.floor((area.bottom - area.top) / 30));
    const yLog = s.y.axis.log && s.body.t === 'lines';
    const yStep = niceStep(s.y.range.max - s.y.range.min, yCount);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of ticks(s.y.range, yCount, yLog)) {
      const py = Math.round(yt.toPx(v)) + 0.5;
      if (s.y.axis.grid) line(ctx, area.left, py, area.right, py, c.grid);
      line(ctx, area.left - 3, py, area.left, py, c.border);
      ctx.fillText(yLog ? formatTick(v, v) : formatTick(v, yStep), area.left - 5, py);
    }
  }
  // Axis titles.
  ctx.fillStyle = c.muted;
  if (s.x.title) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(s.x.title, (area.left + area.right) / 2, s.height - 1);
  }
  if (s.y.title) {
    ctx.save();
    ctx.translate(FONT_PX, (area.top + area.bottom) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.y.title, 0, 0);
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(area.left, area.top, area.right - area.left, area.bottom - area.top);
  ctx.clip();
  if (s.body.t === 'lines') drawLines(ctx, s.body, area, xt, yt, s.x.range, c);
  else if (s.body.t === 'intensity') drawIntensity(ctx, s.body, xt, yt);
  else drawDigital(ctx, s.body, area, xt);
  for (const [i, cur] of s.cursors.entries()) {
    const px = Math.round(xt.toPx(cur.x)) + 0.5;
    if (!Number.isFinite(px)) continue;
    ctx.setLineDash(i === 0 ? [] : [4, 3]);
    line(ctx, px, area.top, px, area.bottom, cur.color);
    ctx.setLineDash([]);
    if (s.body.t === 'lines' && Number.isFinite(cur.y)) {
      const py = yt.toPx(cur.y);
      if (Number.isFinite(py)) {
        ctx.strokeStyle = cur.color;
        ctx.beginPath();
        ctx.arc(px, py, 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.fillStyle = cur.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(String(i + 1), px + 3, area.top + 1);
  }
  ctx.restore();
  ctx.strokeStyle = c.border;
  ctx.strokeRect(area.left + 0.5, area.top + 0.5, area.right - area.left - 1, area.bottom - area.top - 1);
  return { area, xt, yt };
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function drawLines(ctx: CanvasRenderingContext2D, b: Extract<Body, { t: 'lines' }>, area: Area, xt: Transform, yt: Transform,
  xr: Range, c: Colors): void {
  if (b.sweepAt !== null) {
    const px = Math.round(xt.toPx(b.sweepAt)) + 0.5;
    line(ctx, px, area.top, px, area.bottom, c.subtle);
  }
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  b.series.forEach((s, i) => {
    const pts = decimate(s, xr, area.right - area.left);
    ctx.strokeStyle = b.colors[i] ?? c.fg;
    ctx.beginPath();
    let pen = false;
    let lone: [number, number] | null = null;
    for (let k = 0; k < pts.x.length; k++) {
      const px = xt.toPx(pts.x[k]);
      const py = yt.toPx(pts.y[k]);
      if (!Number.isFinite(px) || !Number.isFinite(py)) {
        pen = false;
        continue;
      }
      if (pen) {
        ctx.lineTo(px, py);
        lone = null;
      } else {
        ctx.moveTo(px, py);
        lone = [px, py];
      }
      pen = true;
    }
    ctx.stroke();
    // A plot with a single point still shows.
    if (pts.x.length === 1 && lone) {
      ctx.fillStyle = b.colors[i] ?? c.fg;
      ctx.beginPath();
      ctx.arc(lone[0], lone[1], 2, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  ctx.lineWidth = 1;
}

const imageCache = new WeakMap<Uint8ClampedArray, HTMLCanvasElement>();

function drawIntensity(ctx: CanvasRenderingContext2D, b: Extract<Body, { t: 'intensity' }>, xt: Transform, yt: Transform): void {
  const img = b.image;
  if (!img || !img.w || !img.h) return;
  let src = imageCache.get(img.data);
  if (!src) {
    src = document.createElement('canvas');
    src.width = img.w;
    src.height = img.h;
    src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.w, img.h), 0, 0);
    imageCache.set(img.data, src);
  }
  ctx.imageSmoothingEnabled = false;
  const x0 = xt.toPx(0);
  const x1 = xt.toPx(img.w);
  const y0 = yt.toPx(img.h);
  const y1 = yt.toPx(0);
  ctx.drawImage(src, x0, y0, x1 - x0, y1 - y0);
}

/** Line i's band: top and bottom pixel, a little apart from its neighbours. */
export function digitalBand(area: Area, lines: number, i: number): { hi: number; lo: number } {
  const band = (area.bottom - area.top) / Math.max(1, lines);
  const top = area.top + band * i;
  const pad = Math.min(6, band * 0.2);
  return { hi: top + pad, lo: top + band - pad };
}

function drawDigitalLabels(ctx: CanvasRenderingContext2D, b: Extract<Body, { t: 'digital' }>, area: Area, c: Colors): void {
  ctx.fillStyle = c.muted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  b.names.forEach((n, i) => {
    const { hi, lo } = digitalBand(area, b.names.length, i);
    ctx.fillText(n, area.left - 5, (hi + lo) / 2);
  });
}

function drawDigital(ctx: CanvasRenderingContext2D, b: Extract<Body, { t: 'digital' }>, area: Area, xt: Transform): void {
  ctx.lineWidth = 1.5;
  b.lines.forEach((l, i) => {
    const { hi, lo } = digitalBand(area, b.lines.length, i);
    ctx.strokeStyle = b.colors[i] ?? 'currentColor';
    ctx.beginPath();
    for (let k = 0; k < l.length; k++) {
      const y = l[k] ? hi : lo;
      const xa = xt.toPx(k);
      const xb = xt.toPx(k + 1);
      if (k === 0) ctx.moveTo(xa, y);
      else ctx.lineTo(xa, y);
      ctx.lineTo(xb, y);
    }
    ctx.stroke();
  });
  ctx.lineWidth = 1;
}

// Intensity graphs: a 2D array to colours. m[i][j] is the value at x index i and y index j (rows are x, as a
// measurement loop builds them one scan per row). Pure, no DOM.
import type { ColorMapName } from '../../shared/charts';
import { transform, type Range } from './scale';

type RGB = [number, number, number];

/** Colour stops from 0 to 1. Viridis is the CC0 perceptual map (sampled at five stops). */
const MAPS: Record<ColorMapName, RGB[]> = {
  viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
  gray: [[0, 0, 0], [255, 255, 255]],
  heat: [[0, 0, 0], [180, 20, 0], [255, 140, 0], [255, 230, 60], [255, 255, 255]],
};

/** The colour at t (0 to 1, clamped) on a map. NaN gives transparent black via `colorAtOrNull`. */
export function colorAt(t: number, name: ColorMapName): RGB {
  const stops = MAPS[name] ?? MAPS.viridis;
  const u = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(u));
  const f = u - i;
  const a = stops[i];
  const b = stops[i + 1];
  return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f)];
}

/** Where v sits on the colour scale, 0 to 1 (clamped). A log scale uses decades. NaN for non-finite v. */
export function scaleT(v: number, z: Range, log: boolean): number {
  if (!Number.isFinite(v)) return NaN;
  if (log && v <= 0) return 0;
  const t = transform(z, 0, 1, log).toPx(v);
  return Math.min(1, Math.max(0, t));
}

/** A 2D array's numbers as a matrix (booleans as 0 and 1); anything else, or ragged junk, gives []. */
export function toMatrix(value: unknown): number[][] {
  if (!Array.isArray(value) || !value.every(Array.isArray)) return [];
  return (value as unknown[][]).map((r) => r.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'number' ? v : NaN)));
}

/** Rows (y samples) in the tallest column. */
export function matrixHeight(m: number[][]): number {
  let h = 0;
  for (const c of m) if (c.length > h) h = c.length;
  return h;
}

/**
 * RGBA pixels, one per cell: width = columns (x), height = the tallest column (y), y index 0 at the bottom row.
 * Cells with no value are transparent.
 */
export function intensityPixels(m: number[][], z: Range, log: boolean, name: ColorMapName): { w: number; h: number; data: Uint8ClampedArray } {
  const w = m.length;
  const h = matrixHeight(m);
  const data = new Uint8ClampedArray(w * h * 4);
  // A 256-entry lookup keeps a large matrix cheap.
  const lut = new Uint8ClampedArray(256 * 3);
  for (let k = 0; k < 256; k++) {
    const c = colorAt(k / 255, name);
    lut[k * 3] = c[0];
    lut[k * 3 + 1] = c[1];
    lut[k * 3 + 2] = c[2];
  }
  for (let i = 0; i < w; i++) {
    const col = m[i];
    for (let j = 0; j < col.length; j++) {
      const t = scaleT(col[j], z, log);
      if (Number.isNaN(t)) continue;
      const k = Math.round(t * 255) * 3;
      const at = ((h - 1 - j) * w + i) * 4;
      data[at] = lut[k];
      data[at + 1] = lut[k + 1];
      data[at + 2] = lut[k + 2];
      data[at + 3] = 255;
    }
  }
  return { w, h, data };
}

/** CSS gradient stops for the colour scale legend (bottom = min), as rgb() colours. */
export function gradientCss(name: ColorMapName, steps = 8): string {
  const parts: string[] = [];
  for (let k = 0; k <= steps; k++) {
    const c = colorAt(k / steps, name);
    parts.push(`rgb(${c[0]}, ${c[1]}, ${c[2]}) ${Math.round((k / steps) * 100)}%`);
  }
  return 'linear-gradient(0deg,' + parts.join(',') + ')';
}

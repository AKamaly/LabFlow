// Connected components. Foreground is where the grey level is above `level` (or at or below it when `dark`).
import { grayscale, type Image } from './ops';

export interface Blob { area: number; cx: number; cy: number; x: number; y: number; w: number; h: number }
export interface BlobOptions { connectivity?: 4 | 8; level?: number; dark?: boolean; minArea?: number }

/** Blobs in raster order of their first (top-left) pixel. Centroids are pixel-centre coordinates. */
export function findBlobs(im: Image, opts: BlobOptions = {}): Blob[] {
  const { connectivity = 8, level = 127, dark = false, minArea = 1 } = opts;
  const g = grayscale(im).data;
  const { w, h } = im;
  const fg = (i: number) => (dark ? g[i] <= level : g[i] > level);
  const seen = new Uint8Array(w * h);
  const out: Blob[] = [];
  const stack: number[] = [];
  const nbrs = connectivity === 8
    ? [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
    : [[0, -1], [-1, 0], [1, 0], [0, 1]];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !fg(start)) continue;
    let area = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const [dx, dy] of nbrs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (!seen[q] && fg(q)) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (area >= minArea) out.push({ area, cx: sx / area, cy: sy / area, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  return out;
}

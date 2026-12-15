// Pure image operations on { w, h, channels, data } (8 bits per channel, row-major, interleaved).
import type { ImageValue } from '../../shared/types/datatype';

export type Image = ImageValue;
export interface Roi { x: number; y: number; w: number; h: number }

export function makeImage(w: number, h: number, channels: 1 | 3 | 4, fill = 0): Image {
  return { w, h, channels, data: new Uint8Array(w * h * channels).fill(fill) };
}

export function assertImage(v: unknown, what = 'image'): Image {
  const im = v as Image | undefined;
  if (!im || typeof im !== 'object' || !(im.data instanceof Uint8Array) || !(im.w > 0) || !(im.h > 0)
    || (im.channels !== 1 && im.channels !== 3 && im.channels !== 4) || im.data.length !== im.w * im.h * im.channels) {
    throw new Error(`The ${what} input needs an image with at least one pixel.`);
  }
  return im;
}

/** Luma of pixel i (Rec. 601, rounded). Alpha is ignored. */
function lumaAt(im: Image, i: number): number {
  const d = im.data;
  if (im.channels === 1) return d[i];
  const p = i * im.channels;
  return Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
}

export function grayscale(im: Image): Image {
  if (im.channels === 1) return { ...im, data: im.data.slice() };
  const out = makeImage(im.w, im.h, 1);
  for (let i = 0; i < im.w * im.h; i++) out.data[i] = lumaAt(im, i);
  return out;
}

/** 256 counts of grey level, over the whole image or a region. */
export function histogram(im: Image, roi?: Roi): number[] {
  const r = roi ? checkRoi(im, roi) : { x: 0, y: 0, w: im.w, h: im.h };
  const h = new Array<number>(256).fill(0);
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) h[lumaAt(im, y * im.w + x)]++;
  return h;
}

/** Otsu's method: the level t that best separates the dark class (<= t) from the light class (> t). Ties take the lowest t. */
export function otsuLevel(im: Image): number {
  const hist = histogram(im);
  const total = im.w * im.h;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let wB = 0;
  let sumB = 0;
  let best = -1;
  let level = 0;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      level = t;
    }
  }
  return level;
}

/** One channel, 255 where the grey level is above `level`, else 0. */
export function threshold(im: Image, level: number): Image {
  const out = makeImage(im.w, im.h, 1);
  for (let i = 0; i < im.w * im.h; i++) out.data[i] = lumaAt(im, i) > level ? 255 : 0;
  return out;
}

export function checkRoi(im: Image, roi: Roi): Roi {
  const r = { x: Math.round(roi.x), y: Math.round(roi.y), w: Math.round(roi.w), h: Math.round(roi.h) };
  if (![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.w < 1 || r.h < 1) throw new Error('The region needs a width and height of at least 1.');
  if (r.x < 0 || r.y < 0 || r.x + r.w > im.w || r.y + r.h > im.h) {
    throw new Error(`The region (x ${r.x}, y ${r.y}, ${r.w} by ${r.h}) is outside the ${im.w} by ${im.h} image.`);
  }
  return r;
}

export function crop(im: Image, roi: Roi): Image {
  const r = checkRoi(im, roi);
  const out = makeImage(r.w, r.h, im.channels);
  const row = r.w * im.channels;
  for (let y = 0; y < r.h; y++) {
    const src = ((r.y + y) * im.w + r.x) * im.channels;
    out.data.set(im.data.subarray(src, src + row), y * row);
  }
  return out;
}

export function resize(im: Image, w: number, h: number, method: 'nearest' | 'bilinear' = 'nearest'): Image {
  w = Math.round(w);
  h = Math.round(h);
  if (!(w >= 1) || !(h >= 1)) throw new Error('The new size needs a width and height of at least 1.');
  const ch = im.channels;
  const out = makeImage(w, h, ch);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (method === 'nearest') {
        const sx = Math.min(im.w - 1, Math.floor(((x + 0.5) * im.w) / w));
        const sy = Math.min(im.h - 1, Math.floor(((y + 0.5) * im.h) / h));
        for (let c = 0; c < ch; c++) out.data[(y * w + x) * ch + c] = im.data[(sy * im.w + sx) * ch + c];
      } else {
        const fx = Math.min(im.w - 1, Math.max(0, ((x + 0.5) * im.w) / w - 0.5));
        const fy = Math.min(im.h - 1, Math.max(0, ((y + 0.5) * im.h) / h - 0.5));
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(im.w - 1, x0 + 1);
        const y1 = Math.min(im.h - 1, y0 + 1);
        const ax = fx - x0;
        const ay = fy - y0;
        for (let c = 0; c < ch; c++) {
          const p = (xx: number, yy: number) => im.data[(yy * im.w + xx) * ch + c];
          const top = p(x0, y0) * (1 - ax) + p(x1, y0) * ax;
          const bot = p(x0, y1) * (1 - ax) + p(x1, y1) * ax;
          out.data[(y * w + x) * ch + c] = Math.round(top * (1 - ay) + bot * ay);
        }
      }
    }
  }
  return out;
}

/** Sobel gradient magnitude of the grey image, clamped to 255. Edge pixels reuse their nearest neighbour. */
export function sobel(im: Image): Image {
  const g = grayscale(im);
  const out = makeImage(im.w, im.h, 1);
  const at = (x: number, y: number) => g.data[Math.min(im.h - 1, Math.max(0, y)) * im.w + Math.min(im.w - 1, Math.max(0, x))];
  for (let y = 0; y < im.h; y++) {
    for (let x = 0; x < im.w; x++) {
      const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
      const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
      out.data[y * im.w + x] = Math.min(255, Math.round(Math.hypot(gx, gy)));
    }
  }
  return out;
}

/** Mean grey level over the image or a region. */
export function meanIntensity(im: Image, roi?: Roi): number {
  const r = roi ? checkRoi(im, roi) : { x: 0, y: 0, w: im.w, h: im.h };
  let sum = 0;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) sum += lumaAt(im, y * im.w + x);
  return sum / (r.w * r.h);
}

/** RGBA to a 3-channel image (drops alpha). */
export function rgbaToRgb(w: number, h: number, rgba: Uint8Array): Image {
  const out = makeImage(w, h, 3);
  for (let i = 0; i < w * h; i++) {
    out.data[i * 3] = rgba[i * 4];
    out.data[i * 3 + 1] = rgba[i * 4 + 1];
    out.data[i * 3 + 2] = rgba[i * 4 + 2];
  }
  return out;
}

export function toRgba(im: Image): Uint8Array {
  const out = new Uint8Array(im.w * im.h * 4);
  for (let i = 0; i < im.w * im.h; i++) {
    if (im.channels === 1) out.set([im.data[i], im.data[i], im.data[i], 255], i * 4);
    else if (im.channels === 3) out.set([im.data[i * 3], im.data[i * 3 + 1], im.data[i * 3 + 2], 255], i * 4);
    else out.set(im.data.subarray(i * 4, i * 4 + 4), i * 4);
  }
  return out;
}

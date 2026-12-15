// Pure geometry for the ImageView control: pointer to image pixels, a dragged rectangle, and its overlay box.
import type { ImageValue } from '../../../shared/types/datatype';

export interface Roi { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }
export interface BoxLike { left: number; top: number; width: number; height: number }

/** Client coordinates to image pixel coordinates, clamped to the image. */
export function pointToImage(clientX: number, clientY: number, box: BoxLike, im: Pick<ImageValue, 'w' | 'h'>): Pt {
  if (box.width <= 0 || box.height <= 0) return { x: 0, y: 0 };
  const x = ((clientX - box.left) / box.width) * im.w;
  const y = ((clientY - box.top) / box.height) * im.h;
  return { x: Math.min(im.w, Math.max(0, x)), y: Math.min(im.h, Math.max(0, y)) };
}

/** The whole-pixel rectangle covering a drag from a to b, or null when it covers no pixels. */
export function rectFromPoints(a: Pt, b: Pt, im: Pick<ImageValue, 'w' | 'h'>): Roi | null {
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x)));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y)));
  const x1 = Math.min(im.w, Math.ceil(Math.max(a.x, b.x)));
  const y1 = Math.min(im.h, Math.ceil(Math.max(a.y, b.y)));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Percent box for an overlay placed over the displayed image. */
export function roiToPercent(roi: Roi, im: Pick<ImageValue, 'w' | 'h'>): { left: string; top: string; width: string; height: string } {
  const p = (v: number, total: number) => `${(v / total) * 100}%`;
  return { left: p(roi.x, im.w), top: p(roi.y, im.h), width: p(roi.w, im.w), height: p(roi.h, im.h) };
}

export function isDrawable(v: unknown): v is ImageValue {
  const im = v as ImageValue | undefined;
  return !!im && im.data instanceof Uint8Array && im.w > 0 && im.h > 0 && im.data.length === im.w * im.h * im.channels;
}

// PNG (pngjs) and JPEG (jpeg-js) codecs, pure JS.
import { decode as jpegDecode, encode as jpegEncode } from 'jpeg-js';
import { PNG } from 'pngjs';
import { makeImage, rgbaToRgb, toRgba, type Image } from './ops';

export type ImageFormat = 'png' | 'jpeg';

export function sniffFormat(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  return null;
}

export function formatFromPath(p: string): ImageFormat | null {
  const e = p.toLowerCase().split('.').pop();
  return e === 'png' ? 'png' : e === 'jpg' || e === 'jpeg' ? 'jpeg' : null;
}

export function decodeImage(bytes: Uint8Array): Image {
  const fmt = sniffFormat(bytes);
  if (fmt === 'png') return decodePng(bytes);
  if (fmt === 'jpeg') return decodeJpeg(bytes);
  throw new Error('This file is not a PNG or JPEG image.');
}

export function decodePng(bytes: Uint8Array): Image {
  let png: PNG;
  try {
    png = PNG.sync.read(Buffer.from(bytes));
  } catch (e) {
    throw new Error(`The PNG file is damaged: ${(e as Error).message}`);
  }
  const { width: w, height: h } = png;
  const meta = png as unknown as { color?: boolean; alpha?: boolean };
  const rgba = new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length);
  if (meta.alpha) return { w, h, channels: 4, data: rgba.slice() };
  if (meta.color) return rgbaToRgb(w, h, rgba);
  const out = makeImage(w, h, 1);
  for (let i = 0; i < w * h; i++) out.data[i] = rgba[i * 4];
  return out;
}

export function decodeJpeg(bytes: Uint8Array): Image {
  try {
    const r = jpegDecode(bytes, { useTArray: true, formatAsRGBA: true });
    return rgbaToRgb(r.width, r.height, r.data);
  } catch (e) {
    throw new Error(`The JPEG file is damaged: ${(e as Error).message}`);
  }
}

export function encodePng(im: Image): Uint8Array {
  const png = new PNG({ width: im.w, height: im.h });
  png.data = Buffer.from(toRgba(im));
  const colorType = im.channels === 1 ? 0 : im.channels === 3 ? 2 : 6;
  return new Uint8Array(PNG.sync.write(png, { colorType, inputColorType: 6, inputHasAlpha: true }));
}

export function encodeJpeg(im: Image, quality = 90): Uint8Array {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  const r = jpegEncode({ data: toRgba(im), width: im.w, height: im.h }, q);
  return new Uint8Array(r.data);
}

export function encodeImage(im: Image, format: ImageFormat, quality?: number): Uint8Array {
  return format === 'png' ? encodePng(im) : encodeJpeg(im, quality);
}

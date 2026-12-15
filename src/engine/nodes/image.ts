// Image nodes: read and write PNG and JPEG, grey, threshold, crop, resize, histogram, blobs, edges, mean intensity,
// and camera grab. An image value is { w, h, channels, data }.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import { findBlobs } from '../image/blob';
import { decodeImage, encodeImage, formatFromPath } from '../image/codec';
import {
  assertImage, crop, grayscale, histogram, makeImage, meanIntensity, otsuLevel, resize, rgbaToRgb, sobel, threshold, type Roi,
} from '../image/ops';
import type { NodeContext, NodeDef, NodeRegistry } from '../registry';

const IMG: DataType = { k: 'image' };
const num = (n: string): { name: string; type: DataType } => ({ name: n, type: { k: 'f64' } });
const ROI: DataType = { k: 'record', fields: [num('x'), num('y'), num('w'), num('h')] };
const POINT: DataType = { k: 'record', fields: [num('x'), num('y')] };
const imgIn = { id: 'image', label: 'image', type: IMG };
const imgOut = { id: 'image', label: 'image', type: IMG };
const resolvePath = (ctx: NodeContext, p: string): string => (isAbsolute(p) ? p : join(ctx.programDir, p));

function roiOf(v: unknown): Roi {
  const r = v as Partial<Roi> | undefined;
  if (!r || typeof r !== 'object') throw new Error('The region needs a record with x, y, w and h.');
  return { x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) };
}

export const SIM_CAMERA_ID = 'SIM::camera';

/** A fixed test picture for the simulated camera: grey ramp with three bright squares. */
export function simulatedFrame(): ReturnType<typeof makeImage> {
  const im = makeImage(64, 48, 3);
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) im.data.set([x * 2, x * 2, x * 2], (y * 64 + x) * 3);
  for (const [sx, sy] of [[6, 6], [30, 10], [44, 28]]) {
    for (let y = sy; y < sy + 10; y++) for (let x = sx; x < sx + 10; x++) im.data.set([255, 255, 255], (y * 64 + x) * 3);
  }
  return im;
}

const read: NodeDef<Record<string, never>> = {
  kind: 'img.read', title: 'Read Image', category: 'Signals', aliases: ['load image', 'open image', 'png', 'jpeg', 'jpg'], glyph: 'IMG',
  inputs: [{ id: 'path', label: 'path', type: { k: 'path' } }],
  outputs: [imgOut],
  effects: 'io',
  doc: 'Reads a PNG or JPEG file into an image. The format comes from the file contents, not its name. Grey PNGs give one channel, colour gives three, and PNGs with transparency give four.',
  async evaluate(i, ctx) {
    const p = String(i.path ?? '').trim();
    if (!p) throw new Error('Read Image needs a path.');
    const full = resolvePath(ctx, p);
    let bytes: Buffer;
    try {
      bytes = await readFile(full);
    } catch (e) {
      throw new Error(`Could not read "${full}": ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
    }
    return { image: decodeImage(bytes) };
  },
};

const write: NodeDef<{ format: 'auto' | 'png' | 'jpeg'; quality: number }> = {
  kind: 'img.write', title: 'Write Image', category: 'Signals', aliases: ['save image', 'png', 'jpeg', 'jpg'], glyph: 'IMG>',
  inputs: [imgIn, { id: 'path', label: 'path', type: { k: 'path' } }],
  outputs: [{ id: 'path', label: 'path', type: { k: 'path' } }],
  config: z.object({ format: z.enum(['auto', 'png', 'jpeg']).default('auto'), quality: z.number().int().min(1).max(100).default(90) }),
  effects: 'io',
  doc: 'Writes an image to a PNG or JPEG file. With format auto, the file extension picks the format (png, jpg or jpeg). PNG keeps every pixel exactly. JPEG is smaller and loses detail, and quality sets how much.',
  async evaluate(i, ctx, cfg) {
    const im = assertImage(i.image);
    const p = String(i.path ?? '').trim();
    if (!p) throw new Error('Write Image needs a path.');
    const fmt = cfg.format === 'auto' ? formatFromPath(p) : cfg.format;
    if (!fmt) throw new Error('Cannot tell the format from the file name. End it with .png, .jpg or .jpeg, or set the format.');
    const full = resolvePath(ctx, p);
    try {
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, encodeImage(im, fmt, cfg.quality));
    } catch (e) {
      throw new Error(`Could not write "${full}": ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
    }
    return { path: full };
  },
};

const gray: NodeDef<Record<string, never>> = {
  kind: 'img.grayscale', title: 'Grayscale', category: 'Signals', aliases: ['grey', 'gray', 'monochrome'], glyph: 'GRY',
  inputs: [imgIn], outputs: [imgOut], effects: 'pure',
  doc: 'Turns an image into one grey channel by weighting red, green and blue by how bright the eye sees them. Alpha is ignored.',
  evaluate: (i) => ({ image: grayscale(assertImage(i.image)) }),
};

const thresholdNode: NodeDef<{ mode: 'otsu' | 'manual' }> = {
  kind: 'img.threshold', title: 'Threshold', category: 'Signals', aliases: ['binarize', 'otsu', 'black and white'], glyph: 'THR',
  inputs: [imgIn, { id: 'level', label: 'level', type: { k: 'f64' }, default: 128 }],
  outputs: [imgOut, { id: 'level', label: 'level used', type: { k: 'f64' } }],
  config: z.object({ mode: z.enum(['otsu', 'manual']).default('otsu') }),
  effects: 'pure',
  doc: 'Makes a one-channel black and white image: 255 where the grey level is above the level, 0 elsewhere. In otsu mode the level is found from the picture by splitting the dark and light pixels as cleanly as possible, and the level input is ignored. In manual mode the level input is used. The level used comes out either way.',
  evaluate(i, _c, cfg) {
    const im = assertImage(i.image);
    const level = cfg.mode === 'otsu' ? otsuLevel(im) : Number(i.level);
    if (!Number.isFinite(level)) throw new Error('The level needs to be a number.');
    return { image: threshold(im, level), level };
  },
};

const cropNode: NodeDef<Record<string, never>> = {
  kind: 'img.crop', title: 'Crop', category: 'Signals', aliases: ['region', 'roi', 'cut'], glyph: 'CRP',
  inputs: [imgIn, { id: 'roi', label: 'region', type: ROI }], outputs: [imgOut], effects: 'pure',
  doc: 'Cuts out the rectangle given by the region record (x, y, w, h, in pixels from the top-left). The rectangle must lie inside the image.',
  evaluate: (i) => ({ image: crop(assertImage(i.image), roiOf(i.roi)) }),
};

const resizeNode: NodeDef<{ method: 'nearest' | 'bilinear' }> = {
  kind: 'img.resize', title: 'Resize', category: 'Signals', aliases: ['scale', 'resample'], glyph: 'RSZ',
  inputs: [imgIn, { id: 'w', label: 'width', type: { k: 'f64' } }, { id: 'h', label: 'height', type: { k: 'f64' } }],
  outputs: [imgOut],
  config: z.object({ method: z.enum(['nearest', 'bilinear']).default('nearest') }),
  effects: 'pure',
  doc: 'Changes the image to a new width and height in pixels. Nearest keeps hard pixel edges and never invents values. Bilinear blends neighbours for a smoother result.',
  evaluate: (i, _c, cfg) => ({ image: resize(assertImage(i.image), Number(i.w), Number(i.h), cfg.method) }),
};

const histogramNode: NodeDef<Record<string, never>> = {
  kind: 'img.histogram', title: 'Histogram', category: 'Signals', aliases: ['grey levels', 'distribution'], glyph: 'HST',
  inputs: [imgIn, { id: 'roi', label: 'region', type: ROI, optional: true }],
  outputs: [{ id: 'counts', label: 'counts', type: { k: 'array', of: { k: 'f64' } } }], effects: 'pure',
  doc: 'Counts how many pixels have each grey level, from 0 to 255, over the whole image or the region if one is wired. Colour images are converted to grey first.',
  evaluate: (i) => ({ counts: histogram(assertImage(i.image), i.roi === undefined ? undefined : roiOf(i.roi)) }),
};

const blobsNode: NodeDef<{ connectivity: 4 | 8; level: number; dark: boolean; minArea: number }> = {
  kind: 'img.blobs', title: 'Find Blobs', category: 'Signals', aliases: ['connected components', 'particles', 'count objects'], glyph: 'BLB',
  inputs: [imgIn],
  outputs: [
    { id: 'count', label: 'count', type: { k: 'i32' } },
    { id: 'areas', label: 'areas', type: { k: 'array', of: { k: 'f64' } } },
    { id: 'centroids', label: 'centroids', type: { k: 'array', of: POINT } },
    { id: 'boxes', label: 'boxes', type: { k: 'array', of: ROI } },
  ],
  config: z.object({
    connectivity: z.union([z.literal(4), z.literal(8)]).default(8),
    level: z.number().min(0).max(255).default(127),
    dark: z.boolean().default(false),
    minArea: z.number().int().min(1).default(1),
  }),
  effects: 'pure',
  doc: 'Finds groups of touching pixels. A pixel counts when its grey level is above the level setting, or at or below it when dark is on. With connectivity 4 pixels join across edges only, with 8 they also join across corners. Groups smaller than min area are dropped. Results come in reading order of each group\'s first pixel: the count, the area of each in pixels, each centre, and each bounding box.',
  evaluate(i, _c, cfg) {
    const blobs = findBlobs(assertImage(i.image), cfg);
    return {
      count: blobs.length,
      areas: blobs.map((b) => b.area),
      centroids: blobs.map((b) => ({ x: b.cx, y: b.cy })),
      boxes: blobs.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
    };
  },
};

const edge: NodeDef<Record<string, never>> = {
  kind: 'img.edge', title: 'Edges', category: 'Signals', aliases: ['sobel', 'gradient', 'edge detect'], glyph: 'EDG',
  inputs: [imgIn], outputs: [imgOut], effects: 'pure',
  doc: 'Finds edges with the Sobel filter. The result is one channel: bright where the grey level changes fast, dark where it is flat. Border pixels reuse their nearest neighbour.',
  evaluate: (i) => ({ image: sobel(assertImage(i.image)) }),
};

const mean: NodeDef<Record<string, never>> = {
  kind: 'img.meanIntensity', title: 'Mean Intensity', category: 'Signals', aliases: ['average brightness', 'mean grey'], glyph: 'AVG',
  inputs: [imgIn, { id: 'roi', label: 'region', type: ROI, optional: true }],
  outputs: [{ id: 'mean', label: 'mean', type: { k: 'f64' } }], effects: 'pure',
  doc: 'The average grey level, 0 to 255, over the whole image or the region if one is wired.',
  evaluate: (i) => ({ mean: meanIntensity(assertImage(i.image), i.roi === undefined ? undefined : roiOf(i.roi)) }),
};

const cameraList: NodeDef<Record<string, never>> = {
  kind: 'img.cameraList', title: 'Camera List', category: 'Signals', aliases: ['cameras', 'webcam', 'devices'], glyph: 'CAM',
  inputs: [],
  outputs: [{ id: 'devices', label: 'devices', type: { k: 'array', of: { k: 'record', fields: [{ name: 'id', type: { k: 'string' } }, { name: 'label', type: { k: 'string' } }] } } }],
  effects: 'ui',
  doc: 'Lists the cameras this Mac can use, each with an id for Grab Image and a name. A simulated camera with id SIM::camera is always listed first, so programs can be tried with no hardware.',
  async evaluate(_i, ctx) {
    const devices = [{ id: SIM_CAMERA_ID, label: 'Simulated camera' }];
    if (ctx.ui.camera) {
      const r = await ctx.ui.camera({ op: 'list' });
      if ('devices' in r) devices.push(...r.devices);
    }
    return { devices };
  },
};

const grab: NodeDef<Record<string, never>> = {
  kind: 'img.grab', title: 'Grab Image', category: 'Signals', aliases: ['camera', 'capture', 'snapshot', 'webcam'], glyph: 'GRB',
  inputs: [{ id: 'device', label: 'device id', type: { k: 'string' }, default: SIM_CAMERA_ID }],
  outputs: [imgOut, { id: 'simulated', label: 'simulated', type: { k: 'bool' } }],
  effects: 'ui',
  doc: 'Takes one picture from a camera and gives it as a colour image. The device id comes from Camera List. The first grab may ask macOS for camera permission. The id SIM::camera gives a fixed test picture and the simulated output is true, so a simulated image is never passed off as a measurement.',
  async evaluate(i, ctx) {
    const id = String(i.device ?? '').trim();
    if (!id) throw new Error('Grab Image needs a device id. Use Camera List to find one.');
    if (id === SIM_CAMERA_ID) return { image: simulatedFrame(), simulated: true };
    if (!ctx.ui.camera) throw new Error('This run has no camera access.');
    const r = await ctx.ui.camera({ op: 'grab', deviceId: id });
    if (!('frame' in r)) throw new Error('The camera did not return a picture.');
    const { w, h, rgba } = r.frame;
    if (!(w > 0 && h > 0) || rgba.length !== w * h * 4) throw new Error('The camera returned a damaged picture.');
    return { image: rgbaToRgb(w, h, rgba), simulated: false };
  },
};

export function registerImage(reg: NodeRegistry): void {
  for (const d of [read, write, gray, thresholdNode, cropNode, resizeNode, histogramNode, blobsNode, edge, mean, cameraList, grab]) reg.register(d);
}

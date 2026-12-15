import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeImage } from '../image/ops';
import { resolvePorts } from '../registry';
import { run, runAsync, testRegistry } from './test-helpers';

function squares() {
  const im = makeImage(20, 12, 1);
  for (const [sx, sy, s] of [[1, 1, 3], [8, 2, 4], [15, 6, 5]]) {
    for (let y = sy; y < sy + s; y++) for (let x = sx; x < sx + s; x++) im.data[y * 20 + x] = 255;
  }
  return im;
}

describe('image nodes', () => {
  it('img.blobs on 3 squares gives count 3 and exact areas, centroids and boxes', () => {
    const r = run('img.blobs', { image: squares() });
    expect(r.count).toBe(3);
    expect(r.areas).toEqual([9, 16, 25]);
    expect(r.centroids[0]).toEqual({ x: 2, y: 2 });
    expect(r.boxes[2]).toEqual({ x: 15, y: 6, w: 5, h: 5 });
  });
  it('img.threshold otsu splits two tones, manual uses the level input', () => {
    const im = makeImage(10, 1, 1, 50);
    im.data.fill(200, 5);
    const o = run('img.threshold', { image: im });
    expect(Array.from(o.image.data)).toEqual([0, 0, 0, 0, 0, 255, 255, 255, 255, 255]);
    expect(o.level).toBeGreaterThanOrEqual(50);
    const m = run('img.threshold', { image: im, level: 220 }, { mode: 'manual' });
    expect(m.image.data.every((v: number) => v === 0)).toBe(true);
    expect(m.level).toBe(220);
  });
  it('img.crop, resize, edge, histogram, meanIntensity, grayscale', () => {
    const im = squares();
    expect(run('img.crop', { image: im, roi: { x: 8, y: 2, w: 4, h: 4 } }).image.data.every((v: number) => v === 255)).toBe(true);
    expect(() => run('img.crop', { image: im, roi: { x: 19, y: 0, w: 4, h: 4 } })).toThrow('outside the 20 by 12 image');
    expect(run('img.resize', { image: im, w: 10, h: 6 }).image).toMatchObject({ w: 10, h: 6 });
    expect(run('img.edge', { image: im }).image.data[2 * 20 + 7]).toBeGreaterThan(0);
    const h = run('img.histogram', { image: im }).counts;
    expect([h[0], h[255]]).toEqual([240 - 50, 50]);
    expect(run('img.meanIntensity', { image: im }).mean).toBeCloseTo((50 * 255) / 240, 9);
    expect(run('img.meanIntensity', { image: im, roi: { x: 8, y: 2, w: 4, h: 4 } }).mean).toBe(255);
    expect(run('img.grayscale', { image: makeImage(2, 2, 3, 10) }).image.channels).toBe(1);
  });
  it('rejects a non-image input', () => {
    expect(() => run('img.grayscale', { image: 5 })).toThrow('needs an image');
    expect(() => run('img.grayscale', { image: makeImage(0, 0, 1) })).toThrow('needs an image');
  });
  it('img.write then img.read round-trips PNG pixels and picks the format from the name', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lf-img-'));
    const im = makeImage(5, 4, 3);
    im.data.forEach((_, i) => { im.data[i] = (i * 53) % 256; });
    const w = await runAsync('img.write', { image: im, path: 'out/a.png' }, {}, { programDir: dir });
    const r = await runAsync('img.read', { path: w.path }, {}, { programDir: dir });
    expect(Buffer.from(r.image.data).equals(Buffer.from(im.data))).toBe(true);
    await runAsync('img.write', { image: im, path: 'a.jpg' }, { quality: 80 }, { programDir: dir });
    expect((await runAsync('img.read', { path: 'a.jpg' }, {}, { programDir: dir })).image.channels).toBe(3);
    await expect(runAsync('img.write', { image: im, path: 'a.bmp' }, {}, { programDir: dir })).rejects.toThrow('Cannot tell the format');
    await expect(runAsync('img.read', { path: 'missing.png' }, {}, { programDir: dir })).rejects.toThrow('Could not read');
  });
  it('camera: simulated by default, real frames come through the UI bridge', async () => {
    const list = await runAsync('img.cameraList', {}, {}, { ui: {} as any });
    expect(list.devices).toEqual([{ id: 'SIM::camera', label: 'Simulated camera' }]);
    const sim = await runAsync('img.grab', { device: 'SIM::camera' }, {}, { ui: {} as any });
    expect(sim.simulated).toBe(true);
    expect(sim.image).toMatchObject({ w: 64, h: 48, channels: 3 });
    const rgba = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]);
    const calls: unknown[] = [];
    const ui = { camera: async (req: any) => { calls.push(req); return req.op === 'list' ? { devices: [{ id: 'cam1', label: 'FaceTime' }] } : { frame: { w: 2, h: 1, rgba } }; } };
    expect((await runAsync('img.cameraList', {}, {}, { ui: ui as any })).devices).toHaveLength(2);
    const g = await runAsync('img.grab', { device: 'cam1' }, {}, { ui: ui as any });
    expect(Array.from(g.image.data)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(g.simulated).toBe(false);
    expect(calls[1]).toEqual({ op: 'grab', deviceId: 'cam1' });
    await expect(runAsync('img.grab', { device: 'cam1' }, {}, { ui: {} as any })).rejects.toThrow('no camera access');
  });
  it('ports resolve with image types', () => {
    const r = resolvePorts(testRegistry().get('img.blobs')!, {}, { image: { k: 'image' } });
    expect(r).toMatchObject({ outputs: [{ id: 'count', type: { k: 'i32' } }, { id: 'areas' }, { id: 'centroids' }, { id: 'boxes' }] });
  });
});

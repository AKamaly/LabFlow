import { describe, expect, it } from 'vitest';
import { findBlobs } from './blob';
import { decodeImage, encodeImage, encodeJpeg, encodePng } from './codec';
import { checkRoi, crop, grayscale, histogram, makeImage, meanIntensity, otsuLevel, resize, sobel, threshold, type Image } from './ops';

function square(im: Image, x0: number, y0: number, s: number, v: number): void {
  for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) im.data[y * im.w + x] = v;
}

function pattern(channels: 1 | 3 | 4): Image {
  const im = makeImage(7, 5, channels);
  im.data.forEach((_, i) => { im.data[i] = (i * 37 + 11) % 256; });
  return im;
}

describe('codec', () => {
  it('PNG round-trip is byte-identical in pixels', () => {
    for (const ch of [1, 3, 4] as const) {
      const im = pattern(ch);
      const back = decodeImage(encodePng(im));
      expect(back.channels).toBe(ch);
      expect([back.w, back.h]).toEqual([7, 5]);
      expect(Buffer.from(back.data).equals(Buffer.from(im.data))).toBe(true);
    }
  });
  it('JPEG round-trip keeps size and stays close on a flat image', () => {
    const im = makeImage(16, 16, 3, 120);
    const back = decodeImage(encodeJpeg(im, 95));
    expect([back.w, back.h, back.channels]).toEqual([16, 16, 3]);
    expect(Math.abs(back.data[0] - 120)).toBeLessThanOrEqual(3);
    expect(encodeImage(im, 'jpeg').length).toBeGreaterThan(100);
  });
  it('refuses bytes that are not an image, and damaged PNGs', () => {
    expect(() => decodeImage(new Uint8Array([1, 2, 3, 4]))).toThrow('not a PNG or JPEG');
    const png = encodePng(pattern(3));
    expect(() => decodeImage(png.slice(0, 20))).toThrow('PNG file is damaged');
  });
});

describe('ops', () => {
  it('Otsu threshold of a two-tone image splits the tones', () => {
    const im = makeImage(10, 10, 1, 50);
    square(im, 2, 2, 5, 200);
    const t = otsuLevel(im);
    expect(t).toBeGreaterThanOrEqual(50);
    expect(t).toBeLessThan(200);
    const b = threshold(im, t);
    expect(b.data[0]).toBe(0);
    expect(b.data[2 * 10 + 2]).toBe(255);
    expect(b.data.filter((v) => v === 255).length).toBe(25);
  });
  it('grayscale uses luma, histogram counts every pixel', () => {
    const im = makeImage(2, 1, 3);
    im.data.set([255, 0, 0, 0, 255, 0]);
    expect(Array.from(grayscale(im).data)).toEqual([76, 150]);
    const h = histogram(im);
    expect(h[76]).toBe(1);
    expect(h.reduce((a, b) => a + b, 0)).toBe(2);
  });
  it('crop copies the region and refuses one outside the image', () => {
    const im = pattern(1);
    const c = crop(im, { x: 1, y: 2, w: 3, h: 2 });
    expect([c.w, c.h]).toEqual([3, 2]);
    expect(c.data[0]).toBe(im.data[2 * 7 + 1]);
    expect(() => crop(im, { x: 5, y: 0, w: 3, h: 1 })).toThrow('outside the 7 by 5 image');
    expect(() => checkRoi(im, { x: 0, y: 0, w: 0, h: 1 })).toThrow('at least 1');
  });
  it('resize nearest doubles pixels, bilinear blends', () => {
    const im = makeImage(2, 1, 1);
    im.data.set([0, 100]);
    expect(Array.from(resize(im, 4, 1).data)).toEqual([0, 0, 100, 100]);
    const b = resize(im, 3, 1, 'bilinear');
    expect(b.data[0]).toBe(0);
    expect(b.data[1]).toBe(50);
    expect(b.data[2]).toBe(100);
  });
  it('sobel finds a vertical edge and is zero on a flat image', () => {
    const im = makeImage(6, 6, 1);
    square(im, 3, 0, 3, 255);
    const e = sobel(im);
    expect(e.data[2 * 6 + 2]).toBe(255);
    expect(e.data[2 * 6 + 0]).toBe(0);
    expect(sobel(makeImage(4, 4, 1, 9)).data.every((v) => v === 0)).toBe(true);
  });
  it('meanIntensity over a region', () => {
    const im = makeImage(4, 4, 1);
    square(im, 0, 0, 2, 100);
    expect(meanIntensity(im)).toBe(25);
    expect(meanIntensity(im, { x: 0, y: 0, w: 2, h: 2 })).toBe(100);
  });
});

describe('blobs', () => {
  it('blobs on a fixture with 3 squares gives count 3 and their exact areas', () => {
    const im = makeImage(20, 12, 1);
    square(im, 1, 1, 3, 255);
    square(im, 8, 2, 4, 255);
    square(im, 15, 6, 5, 255);
    const b = findBlobs(im);
    expect(b.length).toBe(3);
    expect(b.map((x) => x.area)).toEqual([9, 16, 25]);
    expect(b[1]).toMatchObject({ x: 8, y: 2, w: 4, h: 4, cx: 9.5, cy: 3.5 });
  });
  it('connectivity decides whether diagonal pixels join', () => {
    const im = makeImage(3, 3, 1);
    im.data[0] = 255;
    im.data[4] = 255;
    expect(findBlobs(im, { connectivity: 8 }).length).toBe(1);
    expect(findBlobs(im, { connectivity: 4 }).length).toBe(2);
    expect(findBlobs(im, { connectivity: 4, minArea: 2 }).length).toBe(0);
  });
  it('dark mode finds dark blobs', () => {
    const im = makeImage(5, 5, 1, 255);
    square(im, 1, 1, 2, 0);
    expect(findBlobs(im, { dark: true }).map((b) => b.area)).toEqual([4]);
  });
});

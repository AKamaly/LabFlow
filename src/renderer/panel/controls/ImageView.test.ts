import { describe, expect, it } from 'vitest';
import { isDrawable, pointToImage, rectFromPoints, roiToPercent } from './imageViewMath';

const im = { w: 100, h: 50 };
const box = { left: 10, top: 20, width: 200, height: 100 };

describe('ImageView geometry', () => {
  it('maps pointer to image pixels and clamps outside the image', () => {
    expect(pointToImage(110, 70, box, im)).toEqual({ x: 50, y: 25 });
    expect(pointToImage(-500, 9999, box, im)).toEqual({ x: 0, y: 50 });
    expect(pointToImage(1, 1, { left: 0, top: 0, width: 0, height: 0 }, im)).toEqual({ x: 0, y: 0 });
  });
  it('turns a drag in any direction into a whole-pixel rectangle', () => {
    expect(rectFromPoints({ x: 10.4, y: 5.2 }, { x: 30.1, y: 15.9 }, im)).toEqual({ x: 10, y: 5, w: 21, h: 11 });
    expect(rectFromPoints({ x: 30, y: 15 }, { x: 10, y: 5 }, im)).toEqual({ x: 10, y: 5, w: 20, h: 10 });
    expect(rectFromPoints({ x: 4, y: 4 }, { x: 4, y: 40 }, im)).toBeNull();
    expect(rectFromPoints({ x: 90, y: 40 }, { x: 140, y: 80 }, im)).toEqual({ x: 90, y: 40, w: 10, h: 10 });
  });
  it('places the overlay in percent of the image', () => {
    expect(roiToPercent({ x: 10, y: 5, w: 50, h: 25 }, im)).toEqual({ left: '10%', top: '10%', width: '50%', height: '50%' });
  });
  it('knows what it can draw', () => {
    expect(isDrawable({ w: 2, h: 1, channels: 3, data: new Uint8Array(6) })).toBe(true);
    expect(isDrawable({ w: 2, h: 1, channels: 3, data: new Uint8Array(5) })).toBe(false);
    expect(isDrawable(undefined)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { dataRange, formatTick, formatValue, niceStep, resolveRange, ticks, transform } from './scale';

const AUTO = { auto: true, min: 0, max: 10, log: false };

describe('dataRange', () => {
  it('skips NaN and infinities, and non-positive values for a log axis', () => {
    expect(dataRange([[3, NaN, -2, Infinity], [7]])).toEqual({ min: -2, max: 7 });
    expect(dataRange([[0, -1, 0.5, 100]], true)).toEqual({ min: 0.5, max: 100 });
    expect(dataRange([[NaN]])).toBeNull();
  });
});

describe('resolveRange', () => {
  it('autoscale fits the data, padded by a share of the span', () => {
    expect(resolveRange(AUTO, { min: 0, max: 10 })).toEqual({ min: 0, max: 10 });
    const r = resolveRange(AUTO, { min: 0, max: 10 }, 0.05);
    expect(r.min).toBeCloseTo(-0.5);
    expect(r.max).toBeCloseTo(10.5);
  });
  it('manual scale ignores the data and swaps a reversed range', () => {
    expect(resolveRange({ ...AUTO, auto: false, min: -1, max: 1 }, { min: 0, max: 100 })).toEqual({ min: -1, max: 1 });
    expect(resolveRange({ ...AUTO, auto: false, min: 5, max: 2 }, null)).toEqual({ min: 2, max: 5 });
  });
  it('autoscale with no data falls back to the manual range', () => {
    expect(resolveRange({ ...AUTO, min: 2, max: 4 }, null)).toEqual({ min: 2, max: 4 });
  });
  it('widens a flat line so it draws mid-plot', () => {
    const r = resolveRange(AUTO, { min: 5, max: 5 });
    expect(r.min).toBeLessThan(5);
    expect(r.max).toBeGreaterThan(5);
    expect(resolveRange(AUTO, { min: 0, max: 0 })).toEqual({ min: -1, max: 1 });
  });
  it('a log axis pads in decades and never reaches 0', () => {
    const r = resolveRange({ ...AUTO, log: true }, { min: 1, max: 1000 }, 0.1);
    expect(Math.log10(r.min)).toBeCloseTo(-0.3);
    expect(Math.log10(r.max)).toBeCloseTo(3.3);
    expect(resolveRange({ ...AUTO, auto: false, log: true, min: 0, max: 100 }, null)).toEqual({ min: 0.1, max: 100 });
    expect(resolveRange({ ...AUTO, auto: false, log: true, min: -5, max: -1 }, null)).toEqual({ min: 0.1, max: 10 });
  });
});

describe('transform', () => {
  it('maps linear values to pixels and back, with y growing upward', () => {
    const t = transform({ min: 0, max: 10 }, 100, 0, false);
    expect(t.toPx(0)).toBe(100);
    expect(t.toPx(10)).toBe(0);
    expect(t.toPx(2.5)).toBe(75);
    expect(t.fromPx(50)).toBe(5);
  });
  it('maps log values by decade; 0 and below have no pixel', () => {
    const t = transform({ min: 1, max: 1000 }, 0, 300, true);
    expect(t.toPx(10)).toBeCloseTo(100);
    expect(t.toPx(100)).toBeCloseTo(200);
    expect(t.fromPx(150)).toBeCloseTo(10 ** 1.5);
    expect(t.toPx(0)).toBeNaN();
  });
});

describe('ticks', () => {
  it('uses 1, 2 and 5 steps on a linear axis', () => {
    expect(niceStep(10, 5)).toBe(2);
    expect(niceStep(1, 4)).toBe(0.5);
    expect(ticks({ min: 0, max: 10 }, 5, false)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(ticks({ min: -0.3, max: 0.3 }, 6, false)).toEqual([-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]);
  });
  it('puts ticks at powers of ten on a log axis, with 2 and 5 between when there is room', () => {
    expect(ticks({ min: 1, max: 10000 }, 3, true)).toEqual([1, 100, 10000]);
    expect(ticks({ min: 1, max: 100 }, 8, true)).toEqual([1, 2, 5, 10, 20, 50, 100]);
  });
  it('labels with as many decimals as the step needs', () => {
    expect(formatTick(0.5, 0.5)).toBe('0.5');
    expect(formatTick(2, 2)).toBe('2');
    expect(formatTick(0.25, 0.05)).toBe('0.25');
    expect(formatTick(2e7, 1e7)).toBe('2e+7');
    expect(formatValue(1 / 3)).toBe('0.333333');
    expect(formatValue(1e-9)).toBe('1.0000e-9');
  });
});

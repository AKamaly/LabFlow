import { describe, expect, it } from 'vitest';
import { derivative, integrate, interpolate, resample } from './calculus';

describe('calculus and resampling', () => {
  it('trapezoid integration is exact for a line and starts at 0', () => {
    const dt = 0.1;
    const y = Array.from({ length: 11 }, (_, i) => i * dt);
    const r = integrate(y, dt);
    expect(r[0]).toBe(0);
    r.forEach((v, i) => expect(v).toBeCloseTo((i * dt) ** 2 / 2, 12));
  });
  it('derivative of t^2 is 2t in the interior (central differences)', () => {
    const dt = 0.01;
    const y = Array.from({ length: 50 }, (_, i) => (i * dt) ** 2);
    const d = derivative(y, dt);
    for (let i = 1; i < 49; i++) expect(d[i]).toBeCloseTo(2 * i * dt, 10);
    expect(d[0]).toBeCloseTo(dt, 10);
    expect(derivative([5], 1)).toEqual([0]);
  });
  it('linear interpolation, with NaN outside the data', () => {
    expect(interpolate([0, 1, 2], [0, 10, 0], [0.5, 1.5, 2, -1, 3], 'linear')).toEqual([5, 5, 0, NaN, NaN]);
  });
  it('natural spline passes through the points and is exact for a line', () => {
    const x = [0, 1, 2, 3, 4];
    const y = [0, 1, 0, 1, 0];
    interpolate(x, y, x, 'spline').forEach((v, i) => expect(v).toBeCloseTo(y[i], 12));
    interpolate(x, x.map((v) => 3 * v - 1), [0.25, 2.7], 'spline').forEach((v, i) => expect(v).toBeCloseTo(3 * [0.25, 2.7][i] - 1, 12));
    const s = interpolate([0, 1, 2, 3], [0, 1, 8, 27], [1.5], 'spline')[0];
    expect(s).toBeGreaterThan(3);
    expect(s).toBeLessThan(4);
  });
  it('interpolate needs increasing x', () => {
    expect(() => interpolate([0, 2, 1], [0, 1, 2], [1], 'linear')).toThrow(/increasing/);
  });
  it('resample keeps the span and the line', () => {
    const r = resample(Array.from({ length: 11 }, (_, i) => i), 0.1, 0.025, 'linear');
    expect(r.length).toBe(41);
    expect(r[3]).toBeCloseTo(0.75, 12);
    expect(r[40]).toBeCloseTo(10, 12);
  });
});

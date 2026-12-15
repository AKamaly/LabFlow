import { describe, expect, it } from 'vitest';
import { fitExp, fitLinear, fitPoly } from './fit';

const xs = Array.from({ length: 21 }, (_, i) => i * 0.5 - 3);

describe('fitting', () => {
  it('fitLinear of y=2x+1 gives slope 2, intercept 1, r² 1', () => {
    const r = fitLinear(xs, xs.map((x) => 2 * x + 1));
    expect(r.slope).toBeCloseTo(2, 12);
    expect(r.intercept).toBeCloseTo(1, 12);
    expect(r.r2).toBeCloseTo(1, 12);
    expect(r.fitted[4]).toBeCloseTo(2 * xs[4] + 1, 12);
  });
  it('fitLinear r² drops with scatter', () => {
    const r = fitLinear([0, 1, 2, 3], [0, 2, 1, 3]);
    expect(r.slope).toBeCloseTo(0.8, 12);
    expect(r.r2).toBeCloseTo(0.64, 12);
  });
  it('fitLinear refuses mismatched or too-short lists', () => {
    expect(() => fitLinear([1, 2], [1])).toThrow(/same length/);
    expect(() => fitLinear([1], [1])).toThrow(/at least 2/);
    expect(() => fitLinear([1, 1, 1], [1, 2, 3])).toThrow(/x values must not all be equal/);
  });
  it('fitPoly recovers a cubic', () => {
    const r = fitPoly(xs, xs.map((x) => 0.5 - 2 * x + 0.25 * x * x + 0.1 * x ** 3), 3);
    [0.5, -2, 0.25, 0.1].forEach((c, i) => expect(r.coefficients[i]).toBeCloseTo(c, 9));
    expect(r.r2).toBeCloseTo(1, 12);
  });
  it('fitPoly order 1 matches fitLinear', () => {
    const y = xs.map((x) => Math.sin(x) + x);
    const p = fitPoly(xs, y, 1);
    const l = fitLinear(xs, y);
    expect(p.coefficients[0]).toBeCloseTo(l.intercept, 10);
    expect(p.coefficients[1]).toBeCloseTo(l.slope, 10);
    expect(() => fitPoly([1, 2, 3], [1, 2, 3], 3)).toThrow(/at least 4 points/);
  });
  it('fitExp recovers amplitude and rate, also with negative samples', () => {
    const t = Array.from({ length: 40 }, (_, i) => i * 0.05);
    const r = fitExp(t, t.map((x) => 3 * Math.exp(-2 * x)));
    expect(r.amplitude).toBeCloseTo(3, 9);
    expect(r.rate).toBeCloseTo(-2, 9);
    const wiggle = t.map((x, i) => -5 * Math.exp(0.8 * x) + (i % 2 ? 0.01 : -0.01));
    const n = fitExp(t, wiggle);
    expect(n.amplitude).toBeCloseTo(-5, 1);
    expect(n.rate).toBeCloseTo(0.8, 2);
    expect(n.r2).toBeGreaterThan(0.999);
  });
});

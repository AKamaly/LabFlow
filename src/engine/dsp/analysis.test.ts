// Numeric checks against known values: inverse FFT, convolution and correlation of short sequences, linear
// algebra identities, and Bessel prototype poles from the textbook polynomials.
import { describe, expect, it } from 'vitest';
import { convolve, crossCorrelate, deconvolve } from './correlate';
import { fft, ifft } from './fft';
import { besselPoles, designIir, sosGainDb } from './filter';
import { determinant, dot, inverse, matMul, solve } from './linalg';
import { gaussian } from './test-signals';

const close = (a: ArrayLike<number>, b: ArrayLike<number>, tol = 1e-9) => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i]), `index ${i}: ${a[i]} vs ${b[i]}`).toBeLessThan(tol);
};

describe('inverse FFT', () => {
  it('ifft(fft(x)) gives x back for power of two and other lengths', () => {
    for (const n of [1, 2, 8, 64, 7, 100, 1000]) {
      const x = gaussian(n, 1, n);
      const X = fft(x);
      const r = ifft(X.re, X.im);
      close(r.re, x, 1e-9);
      close(r.im, new Array(n).fill(0), 1e-9);
    }
  });
  it('a single bin inverts to a complex exponential', () => {
    const n = 16;
    const re = new Array(n).fill(0);
    re[3] = n;
    const r = ifft(re, new Array(n).fill(0));
    close(r.re, Array.from({ length: n }, (_, t) => Math.cos((2 * Math.PI * 3 * t) / n)));
    close(r.im, Array.from({ length: n }, (_, t) => Math.sin((2 * Math.PI * 3 * t) / n)));
  });
});

describe('convolution and correlation', () => {
  it('convolves known sequences (polynomial product)', () => {
    expect(convolve([1, 2, 3], [0, 1, 0.5])).toEqual([0, 1, 2.5, 4, 1.5]);
    expect(convolve([1, 1], [1, -1])).toEqual([1, 0, -1]);
    expect(convolve([], [1])).toEqual([]);
  });
  it('the FFT path agrees with direct sums for long inputs', () => {
    const x = gaussian(700, 1, 3);
    const h = gaussian(300, 1, 4);
    const direct = new Array(999).fill(0);
    for (let i = 0; i < 700; i++) for (let j = 0; j < 300; j++) direct[i + j] += x[i] * h[j];
    close(convolve(x, h), direct, 1e-9);
  });
  it('cross-correlates known sequences with lags', () => {
    const { r, lags } = crossCorrelate([1, 2, 3], [0, 1, 0.5]);
    expect(lags).toEqual([-2, -1, 0, 1, 2]);
    close(r, [0.5, 2, 3.5, 3, 0]);
  });
  it('the correlation peak finds a known delay', () => {
    const s = gaussian(200, 1, 9);
    const delayed = [...new Array(17).fill(0), ...s].slice(0, 200);
    const { r, lags } = crossCorrelate(delayed, s);
    const best = r.indexOf(Math.max(...r));
    expect(lags[best]).toBe(17);
  });
  it('autocorrelation of [1, 2, 3] and the normalizations', () => {
    close(crossCorrelate([1, 2, 3], [1, 2, 3]).r, [3, 8, 14, 8, 3]);
    close(crossCorrelate([1, 2, 3], [1, 2, 3], 'biased').r, [1, 8 / 3, 14 / 3, 8 / 3, 1]);
    close(crossCorrelate([1, 2, 3], [1, 2, 3], 'unbiased').r, [3, 4, 14 / 3, 4, 3]);
  });
  it('deconvolution undoes convolution', () => {
    const x = [1, -2, 0.5, 4];
    const h = [2, 1, -1];
    const { x: back, remainder } = deconvolve(convolve(x, h), h);
    close(back, x);
    close(remainder, new Array(6).fill(0));
    expect(() => deconvolve([1, 2], [0, 1])).toThrow(/must not start with 0/);
  });
});

describe('linear algebra', () => {
  const A = [[4, -2, 1], [3, 6, -4], [2, 1, 8]];
  const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  it('matrix product of known matrices', () => {
    expect(matMul([[1, 2], [3, 4]], [[5, 6], [7, 8]])).toEqual([[19, 22], [43, 50]]);
    expect(matMul([[1, 2, 3]], [[1], [2], [3]])).toEqual([[14]]);
    expect(() => matMul([[1, 2]], [[1, 2]])).toThrow(/2 columns but B has 1 rows/);
  });
  it('inverse times A is the identity', () => {
    const inv = inverse(A);
    matMul(inv, A).forEach((row, i) => close(row, I3[i], 1e-12));
    matMul(A, inv).forEach((row, i) => close(row, I3[i], 1e-12));
    expect(inverse([[2, 0], [0, 4]])).toEqual([[0.5, 0], [0, 0.25]]);
    expect(() => inverse([[1, 2], [2, 4]])).toThrow(/singular/);
    expect(() => inverse([[1, 2, 3], [4, 5, 6]])).toThrow(/square/);
  });
  it('determinants', () => {
    expect(determinant([[1, 2], [3, 4]])).toBeCloseTo(-2, 12);
    expect(determinant(A)).toBeCloseTo(4 * (48 + 4) + 2 * (24 + 8) + (3 - 12), 10);
    expect(determinant([[0, 1], [1, 0]])).toBeCloseTo(-1, 12);
    expect(determinant([[1, 2], [2, 4]])).toBe(0);
    expect(determinant([])).toBe(1);
  });
  it('solves a known system and needs a pivot to do it', () => {
    close(solve([[0, 1], [1, 0]], [2, 3]), [3, 2]);
    const x = [1, -2, 3];
    const b = A.map((row) => dot(row, x));
    close(solve(A, b), x, 1e-12);
    expect(() => solve(A, [1, 2])).toThrow(/3 rows but b has 2/);
  });
  it('dot product', () => {
    expect(dot([1, 2, 3], [4, 5, 6])).toBe(32);
    expect(() => dot([1], [1, 2])).toThrow(/must match/);
  });
});

describe('Bessel filter', () => {
  const sorted = (ps: { re: number; im: number }[]) => [...ps].sort((a, b) => a.im - b.im || a.re - b.re);
  it('prototype poles are the roots of the reverse Bessel polynomials', () => {
    // s^2 + 3s + 3: -1.5 +/- i sqrt(3)/2
    const p2 = sorted(besselPoles(2, 'delay'));
    close([p2[0].re, p2[0].im, p2[1].re, p2[1].im], [-1.5, -Math.sqrt(3) / 2, -1.5, Math.sqrt(3) / 2], 1e-12);
    // s^3 + 6s^2 + 15s + 15: -2.32219, -1.83891 +/- 1.75438i
    const p3 = sorted(besselPoles(3, 'delay'));
    close(p3.map((p) => p.re), [-1.838907, -2.322185, -1.838907], 1e-6);
    close(p3.map((p) => p.im), [-1.754381, 0, 1.754381], 1e-6);
  });
  it('the scaled prototype and the digital filter are -3 dB at the cutoff and 0 dB at DC', () => {
    for (const order of [1, 2, 4, 6, 8]) {
      const sos = designIir('bessel', { type: 'low', order, cutoff: 100, fs: 10000 });
      expect(sosGainDb(sos, 100, 10000)).toBeCloseTo(-3.0103, 3);
      expect(Math.abs(sosGainDb(sos, 0.01, 10000))).toBeLessThan(1e-6);
    }
    const hp = designIir('bessel', { type: 'high', order: 4, cutoff: 500, fs: 10000 });
    expect(sosGainDb(hp, 500, 10000)).toBeCloseTo(-3.0103, 3);
    expect(sosGainDb(hp, 4999, 10000)).toBeCloseTo(0, 2);
  });
});

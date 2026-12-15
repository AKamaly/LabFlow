import { describe, expect, it } from 'vitest';
import { fft } from './fft';

function dft(x: number[]): { re: number[]; im: number[] } {
  const n = x.length;
  const re: number[] = [];
  const im: number[] = [];
  for (let k = 0; k < n; k++) {
    let r = 0;
    let i = 0;
    for (let t = 0; t < n; t++) {
      r += x[t] * Math.cos((-2 * Math.PI * k * t) / n);
      i += x[t] * Math.sin((-2 * Math.PI * k * t) / n);
    }
    re.push(r);
    im.push(i);
  }
  return { re, im };
}

describe('fft', () => {
  for (const n of [1, 2, 8, 64, 7, 12, 100, 243]) {
    it(`matches a direct DFT for n = ${n}`, () => {
      const x = Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1) + (i % 3));
      const got = fft(x);
      const want = dft(x);
      for (let k = 0; k < n; k++) {
        expect(got.re[k]).toBeCloseTo(want.re[k], 8);
        expect(got.im[k]).toBeCloseTo(want.im[k], 8);
      }
    });
  }
  it('gives an empty result for an empty input', () => {
    expect(fft([]).re.length).toBe(0);
  });
});

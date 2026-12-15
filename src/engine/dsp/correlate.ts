// Convolution, correlation and deconvolution of finite sequences. Long inputs go through the FFT; short ones
// are summed directly, which is exact for whole numbers.
import { fft, ifft } from './fft';

const DIRECT_LIMIT = 64 * 1024;   // n * m below this: direct sums

/** Full linear convolution: y[k] = sum_j x[j] h[k - j], length n + m - 1. Empty input gives an empty result. */
export function convolve(x: ArrayLike<number>, h: ArrayLike<number>): number[] {
  const n = x.length;
  const m = h.length;
  if (!n || !m) return [];
  const len = n + m - 1;
  if (n * m <= DIRECT_LIMIT) {
    const y = new Array<number>(len).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) y[i + j] += x[i] * h[j];
    return y;
  }
  let size = 1;
  while (size < len) size <<= 1;
  const xr = new Float64Array(size);
  const hr = new Float64Array(size);
  xr.set(Array.from(x));
  hr.set(Array.from(h));
  const X = fft(xr);
  const H = fft(hr);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let k = 0; k < size; k++) {
    re[k] = X.re[k] * H.re[k] - X.im[k] * H.im[k];
    im[k] = X.re[k] * H.im[k] + X.im[k] * H.re[k];
  }
  return Array.from(ifft(re, im).re.subarray(0, len));
}

export type CorrNorm = 'none' | 'biased' | 'unbiased';

/**
 * Cross-correlation for every lag from -(m - 1) to n - 1: R[lag] = sum_k x[k + lag] y[k] (real sequences).
 * Gives the values and the lags. 'biased' divides by n, 'unbiased' by the number of overlapping samples.
 */
export function crossCorrelate(x: ArrayLike<number>, y: ArrayLike<number>, norm: CorrNorm = 'none'): { r: number[]; lags: number[] } {
  const n = x.length;
  const m = y.length;
  if (!n || !m) return { r: [], lags: [] };
  const rev = Array.from(y).reverse();
  const r = convolve(x, rev);   // r[i] is lag i - (m - 1)
  const lags = r.map((_, i) => i - (m - 1));
  if (norm === 'biased') for (let i = 0; i < r.length; i++) r[i] /= Math.max(n, m);
  if (norm === 'unbiased') {
    for (let i = 0; i < r.length; i++) {
      const lag = lags[i];
      const overlap = Math.min(n, m + lag) - Math.max(0, lag);
      r[i] = overlap > 0 ? r[i] / overlap : 0;
    }
  }
  return { r, lags };
}

/**
 * Deconvolution: the x with convolve(x, h) = y, by polynomial long division. Gives the quotient (length
 * n - m + 1) and the remainder (length n, zero when y really is x convolved with h). h must not start with 0.
 */
export function deconvolve(y: ArrayLike<number>, h: ArrayLike<number>): { x: number[]; remainder: number[] } {
  const n = y.length;
  const m = h.length;
  if (!m) throw new Error('Deconvolution needs a non-empty kernel.');
  if (h[0] === 0) throw new Error('Deconvolution: the kernel must not start with 0.');
  if (n < m) return { x: [], remainder: Array.from(y) };
  const r = Array.from(y);
  const x = new Array<number>(n - m + 1);
  for (let i = 0; i <= n - m; i++) {
    const q = r[i] / h[0];
    x[i] = q;
    for (let j = 0; j < m; j++) r[i + j] -= q * h[j];
    r[i] = 0;
  }
  return { x, remainder: r };
}

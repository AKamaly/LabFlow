// Discrete Fourier transform for any length: radix-2 for powers of two, Bluestein's chirp-z otherwise.
// X[k] = sum_t x[t] e^(-2 pi i k t / n), unscaled.

export interface Spectrum { re: Float64Array; im: Float64Array }

function isPow2(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

/** In-place iterative radix-2 transform. `inverse` flips the sign of the exponent (no 1/n scaling). */
function radix2(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const half = len >> 1;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(ang * k);
      const wi = Math.sin(ang * k);
      for (let s = 0; s < n; s += len) {
        const a = s + k;
        const b = a + half;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

function bluestein(xr: Float64Array, xi: Float64Array): Spectrum {
  const n = xr.length;
  let m = 1;
  while (m < 2 * n - 1) m <<= 1;
  // Chirp w[k] = e^(-i pi k^2 / n); k^2 is reduced mod 2n to keep the angle small.
  const cr = new Float64Array(n);
  const ci = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const ang = (Math.PI * ((k * k) % (2 * n))) / n;
    cr[k] = Math.cos(ang);
    ci[k] = -Math.sin(ang);
  }
  const ar = new Float64Array(m);
  const ai = new Float64Array(m);
  for (let k = 0; k < n; k++) {
    ar[k] = xr[k] * cr[k] - xi[k] * ci[k];
    ai[k] = xr[k] * ci[k] + xi[k] * cr[k];
  }
  const br = new Float64Array(m);
  const bi = new Float64Array(m);
  br[0] = cr[0];
  bi[0] = -ci[0];
  for (let k = 1; k < n; k++) {
    br[k] = br[m - k] = cr[k];
    bi[k] = bi[m - k] = -ci[k];
  }
  radix2(ar, ai, false);
  radix2(br, bi, false);
  for (let k = 0; k < m; k++) {
    const r = ar[k] * br[k] - ai[k] * bi[k];
    ai[k] = ar[k] * bi[k] + ai[k] * br[k];
    ar[k] = r;
  }
  radix2(ar, ai, true);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const r = ar[k] / m;
    const i = ai[k] / m;
    re[k] = r * cr[k] - i * ci[k];
    im[k] = r * ci[k] + i * cr[k];
  }
  return { re, im };
}

/** Forward DFT of a real (or complex, with `imag`) sequence of any length. */
export function fft(real: ArrayLike<number>, imag?: ArrayLike<number>): Spectrum {
  const n = real.length;
  const re = Float64Array.from(real);
  const im = imag ? Float64Array.from(imag) : new Float64Array(n);
  if (n <= 1) return { re, im };
  if (isPow2(n)) {
    radix2(re, im, false);
    return { re, im };
  }
  return bluestein(re, im);
}

/** Inverse DFT of any length, scaled by 1/n so ifft(fft(x)) gives x back. */
export function ifft(real: ArrayLike<number>, imag?: ArrayLike<number>): Spectrum {
  const n = real.length;
  // ifft(X) = conj(fft(conj(X))) / n
  const negIm = new Float64Array(n);
  if (imag) for (let k = 0; k < n; k++) negIm[k] = -imag[k];
  const { re, im } = fft(real, negIm);
  for (let k = 0; k < n; k++) {
    re[k] /= n;
    im[k] = -im[k] / n;
  }
  return { re, im };
}

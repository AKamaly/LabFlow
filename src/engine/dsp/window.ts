// Spectral windows as sums of cosines. Periodic (DFT-even) by default for spectra; symmetric for FIR design.

export const WINDOW_NAMES = ['rect', 'hann', 'hamming', 'blackman', 'flattop'] as const;
export type WindowName = (typeof WINDOW_NAMES)[number];

const COSINE_TERMS: Record<WindowName, number[]> = {
  rect: [1],
  hann: [0.5, 0.5],
  hamming: [0.54, 0.46],
  blackman: [0.42, 0.5, 0.08],
  flattop: [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368],
};

/** 7-term Blackman-Harris (sidelobes near -180 dB), used inside tone analysis. Main lobe is 7 bins each side. */
export const BLACKMAN_HARRIS_7 = [0.27105140069342, 0.43329793923448, 0.21812299954311, 0.06592544638803, 0.01081174209837,
  0.00077658482522, 0.00001388721735];

/** n window coefficients. Periodic windows divide by n, symmetric ones by n - 1. */
export function windowCoefficients(name: WindowName, n: number, symmetric = false): Float64Array {
  const terms = COSINE_TERMS[name];
  if (!terms) throw new Error(`Unknown window "${name}". Use one of ${WINDOW_NAMES.join(', ')}.`);
  return cosineWindow(terms, n, symmetric);
}

/** A window from its cosine-sum terms a0 - a1 cos + a2 cos - ... */
export function cosineWindow(terms: number[], n: number, symmetric = false): Float64Array {
  const w = new Float64Array(n);
  const den = symmetric ? n - 1 : n;
  if (n === 1 || den === 0) return w.fill(1);
  for (let k = 0; k < n; k++) {
    let v = 0;
    for (let j = 0; j < terms.length; j++) v += (j % 2 ? -1 : 1) * terms[j] * Math.cos((2 * Math.PI * j * k) / den);
    w[k] = v;
  }
  return w;
}

/** Coherent gain: the mean of the window, the factor a windowed tone's peak bin is scaled by. */
export function coherentGain(w: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i];
  return w.length ? s / w.length : 0;
}

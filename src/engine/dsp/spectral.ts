// Spectral measurements: power spectrum, harmonic distortion, signal to noise, and peak detection.
import { fft } from './fft';
import { BLACKMAN_HARRIS_7, coherentGain, cosineWindow, windowCoefficients, type WindowName } from './window';

const DB_FLOOR = 1e-30;

function needSamples(title: string, y: ArrayLike<number>, min: number): void {
  if (y.length < min) throw new Error(`${title}: needs at least ${min} samples, got ${y.length}.`);
}

function checkDt(title: string, dt: number): void {
  if (!(dt > 0) || !Number.isFinite(dt)) throw new Error(`${title}: dt must be a positive number of seconds.`);
}

/**
 * Single-sided power spectrum in units squared (rms^2). The window's coherent gain is corrected, so a tone of
 * amplitude A reads A^2/2 in its bin. Bin k is at k * df Hz.
 */
export function powerSpectrum(y: ArrayLike<number>, dt: number, window: WindowName, units: 'dB' | 'linear'): { spectrum: number[]; df: number } {
  const title = 'Power Spectrum';
  needSamples(title, y, 1);
  checkDt(title, dt);
  const n = y.length;
  const w = windowCoefficients(window, n);
  const cg = coherentGain(w);
  const { re, im } = fft(Array.from({ length: n }, (_, i) => y[i] * w[i]));
  const half = Math.floor(n / 2);
  const norm = 1 / (n * cg) ** 2;
  const spectrum: number[] = [];
  for (let k = 0; k <= half; k++) {
    const single = k === 0 || (n % 2 === 0 && k === half) ? 1 : 2;
    const p = single * (re[k] * re[k] + im[k] * im[k]) * norm;
    spectrum.push(units === 'dB' ? 10 * Math.log10(Math.max(p, DB_FLOOR)) : p);
  }
  return { spectrum, df: 1 / (n * dt) };
}

/** Half-width in bins of the 7-term Blackman-Harris main lobe plus one guard bin. */
const LOBE = 8;

interface ToneBins { p: number[]; df: number; k0: number; f0: number; half: number; n: number }

/**
 * Windowed power per bin, scaled so that summing a tone's lobe gives its rms^2, and the fundamental
 * (the strongest bin above the DC lobe).
 */
function toneBins(title: string, y: ArrayLike<number>, dt: number): ToneBins {
  needSamples(title, y, 4 * LOBE);
  checkDt(title, dt);
  const n = y.length;
  const w = cosineWindow(BLACKMAN_HARRIS_7, n);
  let s2 = 0;
  for (let i = 0; i < n; i++) s2 += w[i] * w[i];
  const { re, im } = fft(Array.from({ length: n }, (_, i) => y[i] * w[i]));
  const half = Math.floor(n / 2);
  const p: number[] = [];
  for (let k = 0; k <= half; k++) {
    const single = k === 0 || (n % 2 === 0 && k === half) ? 1 : 2;
    p.push((single * (re[k] * re[k] + im[k] * im[k])) / (n * s2));
  }
  let k0 = LOBE;
  for (let k = LOBE; k <= half; k++) if (p[k] > p[k0]) k0 = k;
  if (k0 <= 2 * LOBE || k0 + LOBE > half) {
    throw new Error(`${title}: needs more periods of the fundamental in the record (at least ${2 * LOBE + 1}), and the fundamental must sit below half the sample rate.`);
  }
  let sum = 0;
  let moment = 0;
  for (let k = k0 - LOBE; k <= k0 + LOBE; k++) {
    sum += p[k];
    moment += k * p[k];
  }
  const df = 1 / (n * dt);
  return { p, df, k0, f0: (moment / sum) * df, half, n };
}

const lobeSum = (p: number[], centre: number, lo = 0, hi = p.length - 1): number => {
  let s = 0;
  for (let k = Math.max(lo, centre - LOBE); k <= Math.min(hi, centre + LOBE); k++) s += p[k];
  return s;
};

/** The bin centres of harmonics 2..maxHarmonic that fit below half the sample rate. */
function harmonicBins(t: ToneBins, maxHarmonic: number): number[] {
  const out: number[] = [];
  for (let h = 2; h <= maxHarmonic; h++) {
    const centre = Math.round((h * t.f0) / t.df);
    if (centre + LOBE > t.half) break;
    out.push(centre);
  }
  return out;
}

export interface Thd { fundamental: number; amplitude: number; harmonics: number[]; thd: number }

/** Total harmonic distortion: the rms sum of harmonics 2..maxHarmonic over the fundamental, in percent. Amplitudes are peak. */
export function harmonicDistortion(y: ArrayLike<number>, dt: number, maxHarmonic: number): Thd {
  const title = 'Harmonic Distortion';
  if (!Number.isInteger(maxHarmonic) || maxHarmonic < 2 || maxHarmonic > 10) throw new Error(`${title}: the highest harmonic must be a whole number from 2 to 10.`);
  const t = toneBins(title, y, dt);
  const fund = lobeSum(t.p, t.k0);
  const powers = harmonicBins(t, maxHarmonic).map((c) => lobeSum(t.p, c));
  const total = powers.reduce((a, b) => a + b, 0);
  return {
    fundamental: t.f0,
    amplitude: Math.sqrt(2 * fund),
    harmonics: powers.map((p) => Math.sqrt(2 * p)),
    thd: (100 * Math.sqrt(total)) / Math.sqrt(fund),
  };
}

/**
 * SNR excludes the fundamental and its harmonics from the noise; SINAD excludes only the fundamental.
 * The noise in the excluded bins (DC and the tone lobes) is estimated from the average of the rest.
 */
export function signalToNoise(y: ArrayLike<number>, dt: number, maxHarmonic: number): { snr: number; sinad: number; fundamental: number } {
  const title = 'Signal to Noise';
  const t = toneBins(title, y, dt);
  const fund = lobeSum(t.p, t.k0);
  const inFund = (k: number) => Math.abs(k - t.k0) <= LOBE;
  const harm = harmonicBins(t, Math.max(2, Math.min(10, Math.trunc(maxHarmonic))));
  const inHarm = (k: number) => harm.some((c) => Math.abs(k - c) <= LOBE);
  const bandBins = t.half; // bins 1..half
  let noise = 0;
  let noiseN = 0;
  let distortion = 0;
  for (let k = LOBE; k <= t.half; k++) {
    if (inFund(k)) continue;
    if (inHarm(k)) {
      distortion += t.p[k];
      continue;
    }
    noise += t.p[k];
    noiseN++;
  }
  if (noiseN === 0) throw new Error(`${title}: no bins are left to measure noise in; use a longer record.`);
  const noisePower = (noise / noiseN) * bandBins;
  // Harmonic lobes hold noise too; take it back out of the distortion so SINAD is not double counted.
  const harmonicBinsUsed = t.p.reduce((a, _v, k) => a + (k >= LOBE && !inFund(k) && inHarm(k) ? 1 : 0), 0);
  const distortionOnly = Math.max(0, distortion - (noise / noiseN) * harmonicBinsUsed);
  const db = (x: number) => 10 * Math.log10(Math.max(x, DB_FLOOR));
  return { snr: db(fund / noisePower), sinad: db(fund / (noisePower + distortionOnly)), fundamental: t.f0 };
}

/**
 * Local maxima at or above `threshold`. A peak must be the highest value within `width` samples centred on it.
 * Single-sample peaks are refined with a parabola through the three samples around them; flat tops give
 * the centre of the flat run. Locations are fractional sample indexes. The first and last samples are never peaks.
 */
export function findPeaks(y: ArrayLike<number>, threshold: number, width: number): { locations: number[]; amplitudes: number[] } {
  if (!Number.isInteger(width) || width < 1) throw new Error('Peak Detector: width must be a whole number of at least 1.');
  const half = Math.floor(width / 2);
  const locations: number[] = [];
  const amplitudes: number[] = [];
  const n = y.length;
  for (let i = 1; i < n - 1; i++) {
    if (!(y[i] > y[i - 1]) || y[i] < threshold) continue;
    let j = i;
    while (j + 1 < n && y[j + 1] === y[i]) j++;
    if (j + 1 >= n || !(y[j + 1] < y[i])) {
      i = j;
      continue;
    }
    let highest = true;
    for (let k = Math.max(0, i - half); k <= Math.min(n - 1, j + half); k++) {
      if (y[k] > y[i]) {
        highest = false;
        break;
      }
    }
    if (highest) {
      if (i === j) {
        const a = y[i - 1];
        const b = y[i];
        const c = y[i + 1];
        const den = a - 2 * b + c;
        const d = den === 0 ? 0 : (0.5 * (a - c)) / den;
        locations.push(i + d);
        amplitudes.push(b - 0.25 * (a - c) * d);
      } else {
        locations.push((i + j) / 2);
        amplitudes.push(y[i]);
      }
    }
    i = j;
  }
  return { locations, amplitudes };
}

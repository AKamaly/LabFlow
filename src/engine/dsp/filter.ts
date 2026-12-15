// Filters: IIR (Butterworth, Chebyshev type I, Bessel) designed as cascaded biquads by the bilinear transform,
// FIR by the window method, a causal moving average and a centred median.
//
// IIR design follows the zero-pole-gain route: an analog low-pass prototype with cutoff 1 rad/s, a frequency
// transform to the prewarped band edges, the bilinear transform, then pairing poles and zeros into sections.
import { abs, add, c, csqrt, div, mul, neg, prod, scale, sub, type C } from './complex';
import { windowCoefficients, type WindowName } from './window';

export type FilterType = 'low' | 'high' | 'band' | 'stop';
export type IirFamily = 'butterworth' | 'chebyshev' | 'bessel';
/** One second-order section: b0 + b1 z^-1 + b2 z^-2 over 1 + a1 z^-1 + a2 z^-2. */
export interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }
export interface IirSpec { type: FilterType; order: number; cutoff: number; upperCutoff?: number; fs: number; rippleDb?: number }
interface Zpk { z: C[]; p: C[]; k: number }

const FAMILY_TITLE: Record<IirFamily, string> = { butterworth: 'Butterworth', chebyshev: 'Chebyshev', bessel: 'Bessel' };

/** Coefficients a0..an (rising powers) of the reverse Bessel polynomial of order n: a_k = (2n-k)! / (2^(n-k) k! (n-k)!). */
function reverseBessel(n: number): number[] {
  const fact = (m: number): number => (m <= 1 ? 1 : m * fact(m - 1));
  return Array.from({ length: n + 1 }, (_, k) => fact(2 * n - k) / (2 ** (n - k) * fact(k) * fact(n - k)));
}

/** Roots of a monic polynomial (rising coefficients, last is 1) by Durand-Kerner, then Newton polishing. */
function polyRoots(a: number[]): C[] {
  const n = a.length - 1;
  const evalAt = (z: C): C => a.reduceRight<C>((acc, k) => add(mul(acc, z), c(k)), c(0));
  const deriv = (z: C): C => a.slice(1).reduceRight<C>((acc, k, i) => add(mul(acc, z), c(k * (i + 1))), c(0));
  let roots = Array.from({ length: n }, (_, i) => mul(c(0.4, 0.9), prod(Array.from({ length: i }, () => c(0.4, 0.9)))));
  for (let it = 0; it < 500; it++) {
    let moved = 0;
    roots = roots.map((r, i) => {
      let den = c(1);
      roots.forEach((q, j) => {
        if (j !== i) den = mul(den, sub(r, q));
      });
      const step = div(evalAt(r), den);
      moved = Math.max(moved, abs(step));
      return sub(r, step);
    });
    if (moved < 1e-14) break;
  }
  return roots.map((r) => {
    let z = r;
    for (let k = 0; k < 3; k++) {
      const d = deriv(z);
      if (abs(d) === 0) break;
      z = sub(z, div(evalAt(z), d));
    }
    return z;
  });
}

/**
 * Bessel low-pass prototype poles of order n. 'delay': unit group delay at DC (the textbook roots, n = 2 gives
 * -1.5 +/- 0.866i). 'mag': scaled so the gain is -3 dB at 1 rad/s, which is what the filter node uses.
 */
export function besselPoles(n: number, norm: 'delay' | 'mag' = 'mag'): C[] {
  const a = reverseBessel(n);
  const p = polyRoots(a);
  if (norm === 'delay') return p;
  // |H(jw)|^2 = a0^2 / |theta(jw)|^2 falls monotonically; find the half-power frequency by bisection.
  const gain2 = (w: number): number => {
    const v = a.reduceRight<C>((acc, k) => add(mul(acc, c(0, w)), c(k)), c(0));
    return (a[0] * a[0]) / (v.re * v.re + v.im * v.im);
  };
  let lo = 0;
  let hi = 1;
  while (gain2(hi) > 0.5) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (gain2(mid) > 0.5) lo = mid;
    else hi = mid;
  }
  const w3 = (lo + hi) / 2;
  return p.map((x) => scale(x, 1 / w3));
}

/** Checks band edges against the sample rate. Gives [low edge, high edge] in Hz (high edge only for band/stop). */
export function checkEdges(title: string, type: FilterType, cutoff: number, upperCutoff: number | undefined, fs: number): [number, number] {
  if (!(fs > 0) || !Number.isFinite(fs)) throw new Error(`${title}: the sample rate must be a positive number (check dt).`);
  const nyq = fs / 2;
  const check = (f: number, what: string) => {
    if (!(f > 0)) throw new Error(`${title}: ${what} must be above 0 Hz.`);
    if (f >= nyq) throw new Error(`${title}: ${what} ${f} Hz must be below half the sample rate (${nyq} Hz).`);
  };
  check(cutoff, 'cutoff');
  if (type === 'band' || type === 'stop') {
    if (upperCutoff === undefined) throw new Error(`${title}: a ${type === 'band' ? 'band-pass' : 'band-stop'} filter needs an upper cutoff.`);
    check(upperCutoff, 'upper cutoff');
    if (upperCutoff <= cutoff) throw new Error(`${title}: the upper cutoff (${upperCutoff} Hz) must be above the cutoff (${cutoff} Hz).`);
    return [cutoff, upperCutoff];
  }
  return [cutoff, cutoff];
}

function prototype(family: IirFamily, n: number, rippleDb: number): Zpk {
  if (family === 'bessel') {
    const bp = besselPoles(n, 'mag');
    return { z: [], p: bp, k: prod(bp.map(neg)).re };
  }
  const p: C[] = [];
  if (family === 'butterworth') {
    for (let k = 0; k < n; k++) {
      const ang = (Math.PI * (2 * k + n + 1)) / (2 * n);
      p.push(c(Math.cos(ang), Math.sin(ang)));
    }
    return { z: [], p, k: 1 };
  }
  const eps = Math.sqrt(10 ** (rippleDb / 10) - 1);
  const mu = Math.asinh(1 / eps) / n;
  for (let k = 0; k < n; k++) {
    const th = (Math.PI * (2 * k + 1)) / (2 * n);
    p.push(c(-Math.sinh(mu) * Math.sin(th), Math.cosh(mu) * Math.cos(th)));
  }
  let k = prod(p.map(neg)).re;
  if (n % 2 === 0) k /= Math.sqrt(1 + eps * eps);
  return { z: [], p, k };
}

function lp2lp({ z, p, k }: Zpk, wo: number): Zpk {
  const deg = p.length - z.length;
  return { z: z.map((x) => scale(x, wo)), p: p.map((x) => scale(x, wo)), k: k * wo ** deg };
}

function lp2hp({ z, p, k }: Zpk, wo: number): Zpk {
  const deg = p.length - z.length;
  const w = c(wo);
  return {
    z: [...z.map((x) => div(w, x)), ...Array.from({ length: deg }, () => c(0))],
    p: p.map((x) => div(w, x)),
    k: k * div(prod(z.map(neg)), prod(p.map(neg))).re,
  };
}

function splitPair(x: C, wo: number): [C, C] {
  const r = csqrt(sub(mul(x, x), c(wo * wo)));
  return [add(x, r), sub(x, r)];
}

function lp2bp({ z, p, k }: Zpk, wo: number, bw: number): Zpk {
  const deg = p.length - z.length;
  return {
    z: [...z.flatMap((x) => splitPair(scale(x, bw / 2), wo)), ...Array.from({ length: deg }, () => c(0))],
    p: p.flatMap((x) => splitPair(scale(x, bw / 2), wo)),
    k: k * bw ** deg,
  };
}

function lp2bs({ z, p, k }: Zpk, wo: number, bw: number): Zpk {
  const deg = p.length - z.length;
  const h = c(bw / 2);
  return {
    z: [...z.flatMap((x) => splitPair(div(h, x), wo)), ...Array.from({ length: deg }, () => c(0, wo)), ...Array.from({ length: deg }, () => c(0, -wo))],
    p: p.flatMap((x) => splitPair(div(h, x), wo)),
    k: k * div(prod(z.map(neg)), prod(p.map(neg))).re,
  };
}

function bilinear({ z, p, k }: Zpk, fs: number): Zpk {
  const f2 = c(2 * fs);
  const deg = p.length - z.length;
  return {
    z: [...z.map((x) => div(add(f2, x), sub(f2, x))), ...Array.from({ length: deg }, () => c(-1))],
    p: p.map((x) => div(add(f2, x), sub(f2, x))),
    k: k * div(prod(z.map((x) => sub(f2, x))), prod(p.map((x) => sub(f2, x)))).re,
  };
}

const IM_TOL = 1e-10;
const isReal = (x: C) => Math.abs(x.im) <= IM_TOL * Math.max(1, abs(x));
const dist = (a: C, b: C) => abs(sub(a, b));

/** Takes the element of `pool` nearest to `target` (optionally only real ones) out of the pool. */
function takeNearest(pool: C[], target: C, realOnly = false): C {
  let best = -1;
  for (let i = 0; i < pool.length; i++) {
    if (realOnly && !isReal(pool[i])) continue;
    if (best < 0 || dist(pool[i], target) < dist(pool[best], target)) best = i;
  }
  if (best < 0) throw new Error('Filter design failed: could not pair poles and zeros.');
  return pool.splice(best, 1)[0];
}

function takeConjugate(pool: C[], x: C): C {
  return takeNearest(pool, c(x.re, -x.im));
}

/** Pairs poles with their nearest zeros into real second-order sections. */
function zpkToSos({ z, p, k }: Zpk): Biquad[] {
  const poles = [...p];
  const zeros = [...z];
  const groups: C[][] = [];
  const realPoles = poles.filter(isReal).sort((a, b) => a.re - b.re);
  const cplx = poles.filter((x) => !isReal(x));
  // Poles nearest the unit circle go last, as they have the highest gain peaks.
  const upper = cplx.filter((x) => x.im > 0).sort((a, b) => abs(a) - abs(b));
  if (realPoles.length % 2 === 1) groups.push([realPoles.shift()!]);
  for (let i = 0; i < realPoles.length; i += 2) groups.push([realPoles[i], realPoles[i + 1]]);
  for (const x of upper) groups.push([x, c(x.re, -x.im)]);
  const sections: Biquad[] = [];
  for (const g of groups) {
    let zs: C[];
    if (g.length === 1) zs = zeros.length ? [takeNearest(zeros, g[0], true)] : [];
    else {
      const first = zeros.length ? takeNearest(zeros, g[0]) : undefined;
      if (!first) zs = [];
      else if (!isReal(first)) zs = [first, takeConjugate(zeros, first)];
      else zs = [first, ...(zeros.some(isReal) ? [takeNearest(zeros, g[1], true)] : [])];
    }
    const [p1, p2] = [g[0], g[1] ?? c(0)];
    const [z1, z2] = [zs[0], zs[1]];
    const b = zs.length === 0 ? [1, 0, 0] : zs.length === 1 ? [1, -z1.re, 0] : [1, -(z1.re + z2.re), mul(z1, z2).re];
    const a = g.length === 1 ? [1, -p1.re, 0] : [1, -(p1.re + p2.re), mul(p1, p2).re];
    sections.push({ b0: b[0], b1: b[1], b2: b[2], a1: a[1], a2: a[2] });
  }
  sections[0] = { ...sections[0], b0: sections[0].b0 * k, b1: sections[0].b1 * k, b2: sections[0].b2 * k };
  return sections;
}

/** Designs a Butterworth or Chebyshev type I filter as cascaded biquads. Chebyshev cutoffs are the ripple band edges. */
export function designIir(family: IirFamily, spec: IirSpec): Biquad[] {
  const title = `${FAMILY_TITLE[family]} Filter`;
  const { type, order, fs } = spec;
  if (!Number.isInteger(order) || order < 1 || order > 8) throw new Error(`${title}: order must be a whole number from 1 to 8.`);
  const ripple = spec.rippleDb ?? 1;
  if (family === 'chebyshev' && !(ripple > 0)) throw new Error(`${title}: ripple must be above 0 dB.`);
  const [f1, f2] = checkEdges(title, type, spec.cutoff, spec.upperCutoff, fs);
  const warp = (f: number) => 2 * fs * Math.tan((Math.PI * f) / fs);
  const proto = prototype(family, order, ripple);
  let analog: Zpk;
  if (type === 'low') analog = lp2lp(proto, warp(f1));
  else if (type === 'high') analog = lp2hp(proto, warp(f1));
  else {
    const w1 = warp(f1);
    const w2 = warp(f2);
    analog = type === 'band' ? lp2bp(proto, Math.sqrt(w1 * w2), w2 - w1) : lp2bs(proto, Math.sqrt(w1 * w2), w2 - w1);
  }
  return zpkToSos(bilinear(analog, fs));
}

/** Complex gain of the cascade at frequency f. */
export function sosResponse(sos: Biquad[], f: number, fs: number): C {
  const w = (2 * Math.PI * f) / fs;
  const z1 = c(Math.cos(w), -Math.sin(w));
  const z2 = mul(z1, z1);
  let h = c(1);
  for (const s of sos) {
    const num = add(add(c(s.b0), scale(z1, s.b1)), scale(z2, s.b2));
    const den = add(add(c(1), scale(z1, s.a1)), scale(z2, s.a2));
    h = mul(h, div(num, den));
  }
  return h;
}

export function sosGainDb(sos: Biquad[], f: number, fs: number): number {
  return 20 * Math.log10(abs(sosResponse(sos, f, fs)));
}

/** Runs the cascade (transposed direct form II). `state` holds two numbers per section and is continued from. */
export function sosFilter(sos: Biquad[], x: ArrayLike<number>, state?: number[]): { y: number[]; state: number[] } {
  const st = state && state.length === sos.length * 2 ? [...state] : new Array(sos.length * 2).fill(0);
  const y = Array.from(x as ArrayLike<number>, Number);
  for (let s = 0; s < sos.length; s++) {
    const { b0, b1, b2, a1, a2 } = sos[s];
    let d1 = st[2 * s];
    let d2 = st[2 * s + 1];
    for (let i = 0; i < y.length; i++) {
      const xi = y[i];
      const yi = b0 * xi + d1;
      d1 = b1 * xi - a1 * yi + d2;
      d2 = b2 * xi - a2 * yi;
      y[i] = yi;
    }
    st[2 * s] = d1;
    st[2 * s + 1] = d2;
  }
  return { y, state: st };
}

export interface FirSpec { type: FilterType; taps: number; cutoff: number; upperCutoff?: number; fs: number; window: WindowName }

/** Window-method FIR taps, normalised to unity gain in the passband centre. */
export function firDesign(spec: FirSpec): number[] {
  const title = 'FIR Filter';
  const { type, taps, fs } = spec;
  if (!Number.isInteger(taps) || taps < 1 || taps > 4097) throw new Error(`${title}: taps must be a whole number from 1 to 4097.`);
  if ((type === 'high' || type === 'stop') && taps % 2 === 0) throw new Error(`${title}: a ${type === 'high' ? 'high-pass' : 'band-stop'} filter needs an odd number of taps.`);
  const [f1, f2] = checkEdges(title, type, spec.cutoff, spec.upperCutoff, fs);
  const mid = (taps - 1) / 2;
  const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
  const lowpass = (f: number) => Array.from({ length: taps }, (_, n) => 2 * (f / fs) * sinc(2 * (f / fs) * (n - mid)));
  const w = windowCoefficients(spec.window, taps, true);
  const impulse = Array.from({ length: taps }, (_, n) => (n === mid ? 1 : 0));
  let h: number[];
  if (type === 'low') h = lowpass(f1);
  else if (type === 'high') h = impulse.map((d, n) => d - lowpass(f1)[n]);
  else {
    const lo = lowpass(f1);
    const hi = lowpass(f2);
    h = type === 'band' ? hi.map((v, n) => v - lo[n]) : impulse.map((d, n) => d - (hi[n] - lo[n]));
  }
  h = h.map((v, n) => v * w[n]);
  // Normalise at DC (low, stop), Nyquist (high) or the band centre (band).
  const fNorm = type === 'low' || type === 'stop' ? 0 : type === 'high' ? 0.5 : (f1 + f2) / 2 / fs;
  let re = 0;
  let im = 0;
  for (let n = 0; n < taps; n++) {
    re += h[n] * Math.cos(2 * Math.PI * fNorm * n);
    im -= h[n] * Math.sin(2 * Math.PI * fNorm * n);
  }
  const g = Math.hypot(re, im);
  return g > 0 ? h.map((v) => v / g) : h;
}

/** Causal convolution, same length as the input, starting from rest. */
export function firFilter(h: ArrayLike<number>, x: ArrayLike<number>): number[] {
  const y = new Array<number>(x.length);
  for (let i = 0; i < x.length; i++) {
    let s = 0;
    for (let k = 0; k < h.length && k <= i; k++) s += h[k] * x[i - k];
    y[i] = s;
  }
  return y;
}

/** Causal mean of the last `width` samples; the first outputs average what is available. */
export function movingAverage(x: ArrayLike<number>, width: number): number[] {
  if (!Number.isInteger(width) || width < 1) throw new Error('Moving Average: width must be a whole number of at least 1.');
  const y: number[] = [];
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i];
    if (i >= width) sum -= x[i - width];
    y.push(sum / Math.min(i + 1, width));
  }
  return y;
}

/** Median of a centred window of `width` samples, cut short at the ends. */
export function medianFilter(x: ArrayLike<number>, width: number): number[] {
  if (!Number.isInteger(width) || width < 1) throw new Error('Median Filter: width must be a whole number of at least 1.');
  const left = Math.floor((width - 1) / 2);
  const right = width - 1 - left;
  const y: number[] = [];
  for (let i = 0; i < x.length; i++) {
    const win: number[] = [];
    for (let j = Math.max(0, i - left); j <= Math.min(x.length - 1, i + right); j++) win.push(x[j]);
    win.sort((a, b) => a - b);
    const m = win.length >> 1;
    y.push(win.length % 2 ? win[m] : (win[m - 1] + win[m]) / 2);
  }
  return y;
}

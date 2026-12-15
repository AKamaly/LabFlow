// Analysis nodes: the complex FFT and its inverse, amplitude and phase spectra, convolution and correlation,
// a Bessel filter, and linear algebra on 2D lists. Signal inputs take a waveform or a list of numbers, as the
// other signal nodes do; the FFT and inverse FFT also take a list of complex numbers.
import { z } from 'zod';
import type { Complex, DataType, Waveform } from '../../shared/types/datatype';
import { convolve, crossCorrelate, deconvolve, type CorrNorm } from '../dsp/correlate';
import { fft, ifft } from '../dsp/fft';
import { leastSquares } from '../dsp/fit';
import { determinant, dot, inverse, matMul, shape, solve } from '../dsp/linalg';
import { coherentGain, windowCoefficients, WINDOW_NAMES, type WindowName } from '../dsp/window';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { DT, iirBase, iirDoc, iirFilter, OUT, readSignal, SIG, type IirCfg } from './dsp';
import { isComplex } from './num-ops';

const F = { k: 'f64' } as const;
const C = { k: 'c128' } as const;
const FL: DataType = { k: 'array', of: F };
const CL: DataType = { k: 'array', of: C };
const M: DataType = { k: 'array', of: FL };
const W = { k: 'waveform' } as const;
const IL: DataType = { k: 'array', of: { k: 'i32' } };

/** Real and imaginary parts of a waveform, a list of numbers or a list of complex numbers, with the sample rate. */
function readComplex(title: string, v: unknown, dtIn: unknown): { re: number[]; im: number[]; dt: number } {
  if (Array.isArray(v) && v.some(isComplex)) {
    const re = v.map((x) => (isComplex(x) ? x.re : Number(x)));
    const im = v.map((x) => (isComplex(x) ? x.im : 0));
    const dt = Number(dtIn ?? 1);
    if (!(dt > 0) || !Number.isFinite(dt)) throw new Error(`${title}: dt must be a positive number of seconds.`);
    return { re, im, dt };
  }
  const s = readSignal(title, v, dtIn);
  return { re: s.y, im: new Array<number>(s.y.length).fill(0), dt: s.dt };
}

const toComplexList = (re: ArrayLike<number>, im: ArrayLike<number>): Complex[] => Array.from(re, (r, k) => ({ re: r, im: im[k] }));

const fftComplex: NodeDef<{ shift: boolean }> = {
  kind: 'sig.fftComplex', title: 'FFT (Complex)', category: 'Signals', aliases: ['fft', 'complex fft', 'dft', 'fourier transform', 'frequency domain', 'phase'], glyph: 'FFT',
  inputs: [{ id: 'x', label: 'signal', type: { any: true } }, DT],
  outputs: [{ id: 'spectrum', label: 'spectrum', type: CL }, { id: 'df', label: 'df (Hz)', type: F }],
  config: z.object({ shift: z.boolean().default(false) }), effects: 'pure',
  doc: 'The discrete Fourier transform of a waveform, a list of numbers or a list of complex numbers, for any length (no zero padding): X[k] = sum of x[n] e^(-2 pi i k n / N), unscaled and two-sided, so a sine of amplitude A over whole cycles gives A N / 2 at its bin. df is the bin spacing fs / N. With shift on, the zero frequency bin moves to the middle (negative frequencies first).',
  evaluate: (i, _c, cfg) => {
    const s = readComplex('FFT (Complex)', i.x, i.dt);
    const n = s.re.length;
    const X = fft(s.re, s.im);
    let out = toComplexList(X.re, X.im);
    if (cfg.shift && n > 1) {
      const h = Math.ceil(n / 2);
      out = [...out.slice(h), ...out.slice(0, h)];
    }
    return { spectrum: out, df: n ? 1 / (s.dt * n) : 0 };
  },
};

const ifftNode: NodeDef = {
  kind: 'sig.ifft', title: 'Inverse FFT', category: 'Signals', aliases: ['ifft', 'inverse fft', 'inverse fourier', 'time domain', 'synthesis'], glyph: 'IFFT',
  inputs: [{ id: 'spectrum', label: 'spectrum', type: { any: true } }],
  outputs: [{ id: 'x', label: 'signal (real part)', type: FL }, { id: 'complex', label: 'signal (complex)', type: CL }],
  effects: 'pure',
  doc: 'The inverse discrete Fourier transform of a two-sided spectrum (a list of complex numbers, or of real numbers), for any length, scaled by 1/N so that the inverse of an FFT gives the original samples back. It gives the real part, which is the signal when the spectrum came from real samples, and the full complex result.',
  evaluate: (i) => {
    if (!Array.isArray(i.spectrum)) throw new Error('Inverse FFT needs a list of complex numbers or numbers.');
    const v = i.spectrum as unknown[];
    const re = v.map((x) => (isComplex(x) ? x.re : Number(x)));
    const im = v.map((x) => (isComplex(x) ? x.im : 0));
    const r = ifft(re, im);
    return { x: Array.from(r.re), complex: toComplexList(r.re, r.im) };
  },
};

type AmpPhaseCfg = { scale: 'peak' | 'rms'; window: 'none' | WindowName; units: 'radians' | 'degrees'; unwrap: boolean };
const ampPhase: NodeDef<AmpPhaseCfg> = {
  kind: 'sig.ampPhase', title: 'Amplitude and Phase Spectrum', category: 'Signals', aliases: ['phase spectrum', 'amplitude spectrum', 'magnitude and phase', 'bode', 'spectrum'], glyph: 'A/ph',
  inputs: [SIG, DT],
  outputs: [{ id: 'amplitude', label: 'amplitude', type: W }, { id: 'phase', label: 'phase', type: W }, { id: 'df', label: 'df (Hz)', type: F }],
  config: z.object({
    scale: z.enum(['peak', 'rms']).default('peak'), window: z.enum(['none', ...WINDOW_NAMES]).default('none'),
    units: z.enum(['radians', 'degrees']).default('radians'), unwrap: z.boolean().default(false),
  }),
  effects: 'pure',
  doc: 'The single-sided amplitude and phase spectra of a real signal, for any length (no zero padding). Both come out as waveforms whose dt is the bin spacing df = fs / N, from 0 Hz to fs / 2. With peak scale a sine of amplitude A over whole cycles shows A at its bin; rms scale shows A / sqrt(2). Phase is relative to a cosine, so a sine shows -90 degrees; unwrap removes the jumps of a full turn. A window divides out its coherent gain so tone amplitudes stay right.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Amplitude and Phase Spectrum', i.x, i.dt);
    const n = s.y.length;
    if (!n) throw new Error('Amplitude and Phase Spectrum: no samples.');
    let y = s.y;
    let gain = 1;
    if (cfg.window !== 'none') {
      const w = windowCoefficients(cfg.window, n);
      y = y.map((v, k) => v * w[k]);
      gain = coherentGain(w);
    }
    const X = fft(y);
    const half = Math.floor(n / 2);
    const amp: number[] = [];
    const ph: number[] = [];
    for (let k = 0; k <= half; k++) {
      const mag = Math.hypot(X.re[k], X.im[k]) / (n * gain);
      const edge = k === 0 || (n % 2 === 0 && k === half);
      amp.push(edge ? mag : (cfg.scale === 'rms' ? Math.SQRT2 : 2) * mag);
      ph.push(Math.atan2(X.im[k], X.re[k]));
    }
    if (cfg.unwrap) {
      for (let k = 1; k < ph.length; k++) {
        let d = ph[k] - ph[k - 1];
        while (d > Math.PI) { ph[k] -= 2 * Math.PI; d -= 2 * Math.PI; }
        while (d < -Math.PI) { ph[k] += 2 * Math.PI; d += 2 * Math.PI; }
      }
    }
    const phase = cfg.units === 'degrees' ? ph.map((p) => (p * 180) / Math.PI) : ph;
    const df = 1 / (s.dt * n);
    return { amplitude: { t0: 0, dt: df, y: amp } satisfies Waveform, phase: { t0: 0, dt: df, y: phase } satisfies Waveform, df };
  },
};

const NORM = z.enum(['none', 'biased', 'unbiased']);
const lagOut: PortDef = { id: 'lags', label: 'lags', type: IL };

const xcorr: NodeDef<{ normalize: CorrNorm }> = {
  kind: 'sig.xcorr', title: 'Cross Correlation', category: 'Signals', aliases: ['cross correlation', 'xcorr', 'correlate', 'time delay', 'lag', 'similarity'], glyph: 'Rxy',
  inputs: [{ id: 'x', label: 'x', type: { any: true } }, { id: 'y', label: 'y', type: { any: true } }],
  outputs: [{ id: 'r', label: 'Rxy', type: FL }, lagOut],
  config: z.object({ normalize: NORM.default('none') }), effects: 'pure',
  doc: 'The cross-correlation of two signals (waveforms or lists of numbers) at every lag from -(length of y - 1) to length of x - 1: Rxy[lag] = sum over k of x[k + lag] y[k]. The lags output lists the lag of each value, so the peak\'s lag is how many samples x trails y. Normalize: none, biased (divided by the longer length) or unbiased (divided by the number of overlapping samples).',
  evaluate: (i, _c, cfg) => {
    const x = readSignal('Cross Correlation', i.x).y;
    const y = readSignal('Cross Correlation', i.y).y;
    const { r, lags } = crossCorrelate(x, y, cfg.normalize);
    return { r, lags };
  },
};

const autocorr: NodeDef<{ normalize: CorrNorm }> = {
  kind: 'sig.autocorr', title: 'Auto Correlation', category: 'Signals', aliases: ['auto correlation', 'autocorrelation', 'periodicity', 'self similarity'], glyph: 'Rxx',
  inputs: [{ id: 'x', label: 'x', type: { any: true } }],
  outputs: [{ id: 'r', label: 'Rxx', type: FL }, lagOut],
  config: z.object({ normalize: NORM.default('none') }), effects: 'pure',
  doc: 'The correlation of a signal with itself at every lag from -(N - 1) to N - 1: Rxx[lag] = sum over k of x[k + lag] x[k]. It is symmetric, its largest value is at lag 0 (the energy of the signal), and repeats in it show the period. Normalize as for Cross Correlation.',
  evaluate: (i, _c, cfg) => {
    const x = readSignal('Auto Correlation', i.x).y;
    return crossCorrelate(x, x, cfg.normalize);
  },
};

const conv: NodeDef = {
  kind: 'sig.convolve', title: 'Convolution', category: 'Signals', aliases: ['convolution', 'convolve', 'conv', 'polynomial multiply', 'impulse response'], glyph: 'x*h',
  inputs: [{ id: 'x', label: 'x', type: { any: true } }, { id: 'h', label: 'h', type: { any: true } }],
  outputs: [{ id: 'y', label: 'x * h', type: FL }], effects: 'pure',
  doc: 'The full linear convolution of two signals (waveforms or lists of numbers): y[k] = sum over j of x[j] h[k - j], with length N + M - 1. It is also the product of two polynomials written as coefficient lists. Short inputs are summed directly, long ones go through the FFT.',
  evaluate: (i) => ({ y: convolve(readSignal('Convolution', i.x).y, readSignal('Convolution', i.h).y) }),
};

const deconv: NodeDef = {
  kind: 'sig.deconvolve', title: 'Deconvolution', category: 'Signals', aliases: ['deconvolution', 'deconvolve', 'polynomial divide', 'inverse filter'], glyph: 'y/h',
  inputs: [{ id: 'y', label: 'y', type: { any: true } }, { id: 'h', label: 'h', type: { any: true } }],
  outputs: [{ id: 'x', label: 'x', type: FL }, { id: 'remainder', label: 'remainder', type: FL }], effects: 'pure',
  doc: 'Undoes a convolution: finds x such that x convolved with h gives y, by polynomial long division, so x has length N - M + 1. The remainder is what is left over (all zeros when y really is x convolved with h). The first value of h must not be 0. Noise in y grows through the division when h is far from minimum phase.',
  evaluate: (i) => deconvolve(readSignal('Deconvolution', i.y).y, readSignal('Deconvolution', i.h).y),
};

const bessel: NodeDef<IirCfg> = {
  kind: 'dsp.bessel', title: 'Bessel Filter', category: 'Signals', aliases: ['bessel', 'iir', 'linear phase', 'flat delay', 'pulse', 'filter'], glyph: 'BS',
  inputs: [SIG, DT], outputs: [OUT],
  config: z.object(iirBase), effects: 'pure',
  doc: iirDoc('Bessel', 'Its group delay is nearly flat in the passband, so pulses keep their shape with little overshoot, at the cost of a slower roll-off than a Butterworth. The analog prototype is scaled so the gain is -3 dB at each cutoff; the bilinear transform bends the flat delay a little near the cutoff. '),
  evaluate: (i, ctx, cfg) => iirFilter('bessel', 'Bessel Filter', i, ctx, cfg),
};

// ---- linear algebra -------------------------------------------------------------------------

const matIn = (id: string, label: string): PortDef => ({ id, label, type: M });

function vectorOrMatrix(v: unknown, who: string): { vec: number[] | null; mat: number[][] | null } {
  if (!Array.isArray(v)) throw new Error(`${who}: B must be a 1D or 2D list of numbers.`);
  if (v.length && Array.isArray(v[0])) return { vec: null, mat: shape(v, who, 'matrix B').m };
  return { vec: (v as unknown[]).map(Number), mat: null };
}

const matMulNode: NodeDef = {
  kind: 'la.matMul', title: 'Matrix Multiply', category: 'Math', aliases: ['matrix multiply', 'matmul', 'a x b', 'matrix product', 'matrix vector'], glyph: 'AxB',
  inputs: [matIn('a', 'A'), { id: 'b', label: 'B', type: { any: true } }],
  outputs: [{ id: 'value', label: 'A x B', type: { shapeOf: 'b', el: F } }], effects: 'pure',
  doc: 'Multiplies matrix A (a 2D list, rows first) by B. With B a 2D list the result is the matrix product, which needs as many columns in A as rows in B. With B a list it is the matrix times vector product and gives a list.',
  evaluate: (i) => {
    const a = shape(i.a, 'Matrix Multiply', 'matrix A');
    const b = vectorOrMatrix(i.b, 'Matrix Multiply');
    if (b.mat) return { value: matMul(a.m, b.mat) };
    return { value: matMul(a.m, b.vec!.map((x) => [x])).map((r) => r[0]) };
  },
};

const inverseNode: NodeDef = {
  kind: 'la.inverse', title: 'Inverse Matrix', category: 'Math', aliases: ['inverse matrix', 'matrix inverse', 'invert', 'inv'], glyph: 'A^-1',
  inputs: [matIn('a', 'A')], outputs: [{ id: 'value', label: 'inverse', type: M }], effects: 'pure',
  doc: 'Gives the inverse of a square matrix, by LU decomposition with partial pivoting, so that A times its inverse is the identity. A singular matrix (determinant 0) is an error. To solve equations, Solve Linear Equations is faster and more accurate than multiplying by the inverse.',
  evaluate: (i) => ({ value: inverse(shape(i.a, 'Inverse Matrix').m) }),
};

const detNode: NodeDef = {
  kind: 'la.det', title: 'Determinant', category: 'Math', aliases: ['determinant', 'det', 'matrix determinant'], glyph: 'det',
  inputs: [matIn('a', 'A')], outputs: [{ id: 'value', label: 'determinant', type: F }], effects: 'pure',
  doc: 'Gives the determinant of a square matrix, by LU decomposition with partial pivoting. A singular matrix gives 0, and an empty matrix gives 1.',
  evaluate: (i) => ({ value: determinant(shape(i.a, 'Determinant').m) }),
};

const solveNode: NodeDef = {
  kind: 'la.solve', title: 'Solve Linear Equations', category: 'Math', aliases: ['solve linear equations', 'linear system', 'ax = b', 'linsolve', 'least squares'], glyph: 'A\\b',
  inputs: [matIn('a', 'A'), { id: 'b', label: 'b', type: FL }],
  outputs: [{ id: 'x', label: 'x', type: FL }], effects: 'pure',
  doc: 'Solves A x = b. A square A is solved exactly by LU decomposition with partial pivoting; a singular A is an error. With more rows than columns (more equations than unknowns) it gives the least squares solution. Fewer rows than columns has no single solution and is an error.',
  evaluate: (i) => {
    const who = 'Solve Linear Equations';
    const a = shape(i.a, who);
    const b = (i.b as unknown[]).map(Number);
    if (a.rows === a.cols) return { x: solve(a.m, b, who) };
    if (a.rows < a.cols) throw new Error(`${who}: A has fewer rows (${a.rows}) than columns (${a.cols}), so there is no single solution.`);
    if (b.length !== a.rows) throw new Error(`${who}: A has ${a.rows} rows but b has ${b.length} values; they must match.`);
    try {
      return { x: leastSquares(a.m, b) };
    } catch {
      throw new Error(`${who}: the columns of A are not independent, so there is no single least squares solution.`);
    }
  },
};

const dotNode: NodeDef = {
  kind: 'la.dot', title: 'Dot Product', category: 'Math', aliases: ['dot product', 'inner product', 'scalar product', 'dot'], glyph: 'x.y',
  inputs: [{ id: 'x', label: 'x', type: FL }, { id: 'y', label: 'y', type: FL }],
  outputs: [{ id: 'value', label: 'x . y', type: F }], effects: 'pure',
  doc: 'Gives the dot product of two lists of the same length: the sum of the products of their elements.',
  evaluate: (i) => ({ value: dot((i.x as unknown[]).map(Number), (i.y as unknown[]).map(Number)) }),
};

export function registerAnalysis(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [fftComplex, ifftNode, ampPhase, xcorr, autocorr, conv, deconv, bessel,
    matMulNode, inverseNode, detNode, solveNode, dotNode];
  for (const d of defs) reg.register(d);
}

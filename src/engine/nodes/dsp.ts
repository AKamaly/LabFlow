// Signal processing nodes. Every signal input takes a waveform or a list of numbers; a waveform result keeps
// the input's t0 and dt, and a list result stays a list. For lists, the dt input gives the sample spacing.
import { z } from 'zod';
import type { Waveform } from '../../shared/types/datatype';
import type { NodeContext, NodeDef, NodeRegistry, PortDef } from '../registry';
import { slot } from '../control/state';
import { derivative, integrate, interpolate, resample } from '../dsp/calculus';
import { designIir, firDesign, firFilter, medianFilter, movingAverage, sosFilter, type Biquad, type IirFamily } from '../dsp/filter';
import { fitExp, fitLinear, fitPoly } from '../dsp/fit';
import { dutyCycle, frequency, histogram, riseTime } from '../dsp/measure';
import { findPeaks, harmonicDistortion, powerSpectrum, signalToNoise } from '../dsp/spectral';
import { coherentGain, windowCoefficients, WINDOW_NAMES } from '../dsp/window';

const F = { k: 'f64' } as const;
const FL = { k: 'array', of: F } as const;
const IL = { k: 'array', of: { k: 'i32' } } as const;
export const SIG: PortDef = { id: 'x', label: 'signal', type: { any: true } };
export const DT: PortDef = { id: 'dt', label: 'dt (s, lists only)', type: F, optional: true, default: 1 };
export const OUT: PortDef = { id: 'y', label: 'signal', type: { sameAs: 'x' } };

export interface Sig { y: number[]; dt: number; t0: number; wave: boolean }

/** Reads a waveform or list. A waveform's own dt wins over the dt input. */
export function readSignal(title: string, v: unknown, dtIn: unknown = 1): Sig {
  let sig: Sig;
  if (Array.isArray(v)) sig = { y: v.map(Number), dt: Number(dtIn ?? 1), t0: 0, wave: false };
  else if (v && typeof v === 'object' && Array.isArray((v as Waveform).y)) {
    const w = v as Waveform;
    sig = { y: w.y.map(Number), dt: Number(w.dt), t0: Number(w.t0), wave: true };
  } else throw new Error(`${title} needs a waveform or a list of numbers.`);
  if (!(sig.dt > 0) || !Number.isFinite(sig.dt)) throw new Error(`${title}: dt must be a positive number of seconds.`);
  return sig;
}

/** Wraps a result like the input: a waveform keeps t0 (and dt unless given), a list stays a list. */
export const like = (s: Sig, y: number[], dt = s.dt): unknown => (s.wave ? { t0: s.t0, dt, y } : y);

const FILTER_TYPES = ['low', 'high', 'band', 'stop'] as const;
const windowEnum = z.enum(WINDOW_NAMES);

const window: NodeDef<{ window: (typeof WINDOW_NAMES)[number] }> = {
  kind: 'dsp.window', title: 'Window', category: 'Signals', aliases: ['window', 'hann', 'hanning', 'hamming', 'blackman', 'flat top', 'taper'], glyph: 'win',
  inputs: [SIG], outputs: [OUT, { id: 'cg', label: 'coherent gain', type: F }],
  config: z.object({ window: windowEnum.default('hann') }), effects: 'pure',
  doc: 'Multiplies a signal by a spectral window (rect, hann, hamming, blackman or flattop) to reduce leakage before a spectrum. The coherent gain is the mean of the window: divide a windowed tone amplitude by it to get the true amplitude.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Window', i.x);
    const w = windowCoefficients(cfg.window, s.y.length);
    return { y: like(s, s.y.map((v, k) => v * w[k])), cg: coherentGain(w) };
  },
};

export interface IirCfg { type: (typeof FILTER_TYPES)[number]; order: number; cutoff: number; upperCutoff: number; continuous: boolean; rippleDb?: number }
export const iirBase = {
  type: z.enum(FILTER_TYPES).default('low'),
  order: z.number().int().min(1).max(8).default(4),
  cutoff: z.number().positive().default(1000),
  upperCutoff: z.number().positive().default(2000),
  continuous: z.boolean().default(false),
};

export function iirFilter(family: IirFamily, title: string, i: Record<string, unknown>, ctx: NodeContext, cfg: IirCfg) {
  const s = readSignal(title, i.x, i.dt);
  const fs = 1 / s.dt;
  const sos = designIir(family, { type: cfg.type, order: cfg.order, cutoff: cfg.cutoff, upperCutoff: cfg.upperCutoff, fs, rippleDb: cfg.rippleDb });
  if (!cfg.continuous) return { y: like(s, sosFilter(sos, s.y).y) };
  // Continuous mode: the filter memory carries over to the next call while the design stays the same.
  const key = JSON.stringify({ family, ...cfg, fs });
  const mem = slot<{ key: string; state?: number[] }>(ctx, 'filter', () => ({ key }));
  if (mem.key !== key) {
    mem.key = key;
    mem.state = undefined;
  }
  const r = sosFilter(sos as Biquad[], s.y, mem.state);
  mem.state = r.state;
  return { y: like(s, r.y) };
}

export const iirDoc = (name: string, extra: string) =>
  `${name} filter (low, high, band or stop), order 1 to 8, built as cascaded second-order sections by the bilinear transform with prewarped cutoffs. Band and stop filters use cutoff as the lower edge and upper cutoff as the upper edge. The sample rate comes from dt. ${extra}With continuous on, the filter remembers its state between calls so consecutive records join without a startup transient.`;

const butterworth: NodeDef<IirCfg> = {
  kind: 'dsp.butterworth', title: 'Butterworth Filter', category: 'Signals', aliases: ['butterworth', 'iir', 'low pass', 'high pass', 'band pass', 'band stop', 'filter'], glyph: 'BW',
  inputs: [SIG, DT], outputs: [OUT],
  config: z.object(iirBase), effects: 'pure',
  doc: iirDoc('Butterworth', 'The passband is maximally flat and the gain is -3 dB at each cutoff. '),
  evaluate: (i, ctx, cfg) => iirFilter('butterworth', 'Butterworth Filter', i, ctx, cfg),
};

const chebyshev: NodeDef<IirCfg> = {
  kind: 'dsp.chebyshev', title: 'Chebyshev Filter', category: 'Signals', aliases: ['chebyshev', 'iir', 'ripple', 'filter'], glyph: 'CH',
  inputs: [SIG, DT], outputs: [OUT],
  config: z.object({ ...iirBase, rippleDb: z.number().positive().max(10).default(1) }), effects: 'pure',
  doc: iirDoc('Chebyshev type I', 'It rolls off faster than a Butterworth of the same order at the cost of passband ripple (rippleDb). The gain at each cutoff is -rippleDb. '),
  evaluate: (i, ctx, cfg) => iirFilter('chebyshev', 'Chebyshev Filter', i, ctx, cfg),
};

const fir: NodeDef<{ type: (typeof FILTER_TYPES)[number]; taps: number; cutoff: number; upperCutoff: number; window: (typeof WINDOW_NAMES)[number] }> = {
  kind: 'dsp.fir', title: 'FIR Filter', category: 'Signals', aliases: ['fir', 'windowed sinc', 'linear phase', 'filter'], glyph: 'FIR',
  inputs: [SIG, DT], outputs: [OUT, { id: 'taps', label: 'coefficients', type: FL }],
  config: z.object({
    type: z.enum(FILTER_TYPES).default('low'), taps: z.number().int().min(1).max(4097).default(51),
    cutoff: z.number().positive().default(1000), upperCutoff: z.number().positive().default(2000), window: windowEnum.default('hamming'),
  }),
  effects: 'pure',
  doc: 'Linear-phase FIR filter designed by the window method and applied by causal convolution from rest, so the output is delayed by (taps - 1) / 2 samples. High-pass and band-stop designs need an odd number of taps. Also gives the coefficients.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('FIR Filter', i.x, i.dt);
    const h = firDesign({ ...cfg, fs: 1 / s.dt });
    return { y: like(s, firFilter(h, s.y)), taps: h };
  },
};

const widthCfg = z.object({ width: z.number().int().min(1).max(100000).default(5) });

const movAvg: NodeDef<{ width: number }> = {
  kind: 'dsp.movingAverage', title: 'Moving Average', category: 'Signals', aliases: ['moving average', 'running mean', 'boxcar', 'smooth'], glyph: 'avg',
  inputs: [SIG], outputs: [OUT], config: widthCfg, effects: 'pure',
  doc: 'Averages each sample with the samples before it, over a window of width samples. The first outputs average only what has arrived so far.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Moving Average', i.x);
    return { y: like(s, movingAverage(s.y, cfg.width)) };
  },
};

const median: NodeDef<{ width: number }> = {
  kind: 'dsp.median', title: 'Median Filter', category: 'Signals', aliases: ['median', 'despike', 'impulse noise'], glyph: 'med',
  inputs: [SIG], outputs: [OUT], config: widthCfg, effects: 'pure',
  doc: 'Replaces each sample by the median of a window of width samples centred on it, which removes short spikes while keeping edges sharp. Near the ends the window is cut short.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Median Filter', i.x);
    return { y: like(s, medianFilter(s.y, cfg.width)) };
  },
};

const spectrum: NodeDef<{ window: (typeof WINDOW_NAMES)[number]; units: 'dB' | 'linear' }> = {
  kind: 'dsp.powerSpectrum', title: 'Power Spectrum', category: 'Signals', aliases: ['power spectrum', 'spectrum', 'psd', 'fft power', 'auto power'], glyph: 'PS',
  inputs: [SIG, DT], outputs: [{ id: 'spectrum', label: 'power', type: FL }, { id: 'df', label: 'df (Hz)', type: F }],
  config: z.object({ window: windowEnum.default('hann'), units: z.enum(['dB', 'linear']).default('dB') }), effects: 'pure',
  doc: 'Single-sided power spectrum from 0 Hz up to half the sample rate, with bin k at k times df. A tone of amplitude A reads A squared over 2 in its bin (the window gain is corrected). In dB the value is 10 log10 of that power, floored at -300 dB.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Power Spectrum', i.x, i.dt);
    return powerSpectrum(s.y, s.dt, cfg.window, cfg.units);
  },
};

const harmonicsCfg = z.object({ harmonics: z.number().int().min(2).max(10).default(10) });

const thd: NodeDef<{ harmonics: number }> = {
  kind: 'dsp.thd', title: 'Harmonic Distortion', category: 'Signals', aliases: ['thd', 'total harmonic distortion', 'harmonics', 'distortion'], glyph: 'THD',
  inputs: [SIG, DT],
  outputs: [{ id: 'thd', label: 'THD (%)', type: F }, { id: 'fundamental', label: 'fundamental (Hz)', type: F },
    { id: 'amplitude', label: 'amplitude', type: F }, { id: 'harmonics', label: 'harmonic amplitudes', type: FL }],
  config: harmonicsCfg, effects: 'pure',
  doc: 'Finds the strongest tone and measures harmonics 2 up to the harmonics setting (at most 10) that lie below half the sample rate. THD is the root sum of squares of the harmonic amplitudes over the fundamental amplitude, in percent. Amplitudes are peak values. Works without coherent sampling; the record needs at least 17 periods.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Harmonic Distortion', i.x, i.dt);
    return { ...harmonicDistortion(s.y, s.dt, cfg.harmonics) };
  },
};

const snr: NodeDef<{ harmonics: number }> = {
  kind: 'dsp.snr', title: 'Signal to Noise', category: 'Signals', aliases: ['snr', 'sinad', 'signal to noise', 'noise floor', 'enob'], glyph: 'SNR',
  inputs: [SIG, DT], outputs: [{ id: 'snr', label: 'SNR (dB)', type: F }, { id: 'sinad', label: 'SINAD (dB)', type: F }],
  config: harmonicsCfg, effects: 'pure',
  doc: 'Signal to noise ratio of the strongest tone, in dB. SNR leaves the harmonics (up to the harmonics setting) out of the noise; SINAD counts them as noise. Noise across the whole band to half the sample rate is estimated from the bins that hold no tone.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Signal to Noise', i.x, i.dt);
    const r = signalToNoise(s.y, s.dt, cfg.harmonics);
    return { snr: r.snr, sinad: r.sinad };
  },
};

const peaks: NodeDef<{ threshold: number; width: number }> = {
  kind: 'dsp.peaks', title: 'Peak Detector', category: 'Signals', aliases: ['peaks', 'peak detect', 'find peaks', 'maxima'], glyph: 'pk',
  inputs: [SIG, DT],
  outputs: [{ id: 'locations', label: 'locations (samples)', type: FL }, { id: 'times', label: 'times (s)', type: FL }, { id: 'amplitudes', label: 'amplitudes', type: FL }],
  config: z.object({ threshold: z.number().default(0), width: z.number().int().min(1).default(3) }), effects: 'pure',
  doc: 'Finds local maxima at or above the threshold. A peak must be the highest point within width samples centred on it, which ignores small ripples. Locations are fractional sample indexes refined by a parabola; times are locations times dt from the start of the record.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Peak Detector', i.x, i.dt);
    const r = findPeaks(s.y, cfg.threshold, cfg.width);
    return { locations: r.locations, times: r.locations.map((l) => l * s.dt), amplitudes: r.amplitudes };
  },
};

const FIT_IN: PortDef[] = [{ id: 'y', label: 'y (signal)', type: { any: true } }, { id: 'x', label: 'x', type: FL, optional: true }];
const FITTED: PortDef = { id: 'fitted', label: 'best fit', type: { sameAs: 'y' } };

/** y from a waveform or list; x from the input, else seconds from the waveform start, else the sample index. */
function fitData(title: string, i: Record<string, unknown>): { s: Sig; x: number[] } {
  const s = readSignal(title, i.y);
  const x = Array.isArray(i.x) ? i.x.map(Number) : s.y.map((_, k) => (s.wave ? k * s.dt : k));
  return { s, x };
}

const fitLin: NodeDef = {
  kind: 'dsp.fitLinear', title: 'Linear Fit', category: 'Signals', aliases: ['linear fit', 'regression', 'least squares', 'line fit', 'slope'], glyph: 'y=mx',
  inputs: FIT_IN, outputs: [{ id: 'slope', label: 'slope', type: F }, { id: 'intercept', label: 'intercept', type: F }, { id: 'r2', label: 'r²', type: F }, FITTED],
  effects: 'pure',
  doc: 'Least squares straight line y = slope x + intercept, with the coefficient of determination r². Without an x input, x is seconds from the waveform start, or the sample index for a list.',
  evaluate: (i) => {
    const { s, x } = fitData('Linear Fit', i);
    const r = fitLinear(x, s.y);
    return { slope: r.slope, intercept: r.intercept, r2: r.r2, fitted: like(s, r.fitted) };
  },
};

const fitPolyNode: NodeDef<{ order: number }> = {
  kind: 'dsp.fitPoly', title: 'Polynomial Fit', category: 'Signals', aliases: ['polynomial fit', 'poly fit', 'curve fit', 'quadratic fit'], glyph: 'poly',
  inputs: FIT_IN, outputs: [{ id: 'coefficients', label: 'coefficients', type: FL }, { id: 'r2', label: 'r²', type: F }, FITTED],
  config: z.object({ order: z.number().int().min(0).max(10).default(2) }), effects: 'pure',
  doc: 'Least squares polynomial of the given order. Coefficients come in rising powers: c0 + c1 x + c2 x² and so on. Without an x input, x is seconds from the waveform start, or the sample index for a list.',
  evaluate: (i, _c, cfg) => {
    const { s, x } = fitData('Polynomial Fit', i);
    const r = fitPoly(x, s.y, cfg.order);
    return { coefficients: r.coefficients, r2: r.r2, fitted: like(s, r.fitted) };
  },
};

const fitExpNode: NodeDef = {
  kind: 'dsp.fitExp', title: 'Exponential Fit', category: 'Signals', aliases: ['exponential fit', 'exp fit', 'decay', 'time constant'], glyph: 'e^x',
  inputs: FIT_IN, outputs: [{ id: 'amplitude', label: 'amplitude', type: F }, { id: 'rate', label: 'rate', type: F }, { id: 'r2', label: 'r²', type: F }, FITTED],
  effects: 'pure',
  doc: 'Least squares fit of y = amplitude e^(rate x). A decay has a negative rate, and its time constant is -1 / rate. Without an x input, x is seconds from the waveform start, or the sample index for a list.',
  evaluate: (i) => {
    const { s, x } = fitData('Exponential Fit', i);
    const r = fitExp(x, s.y);
    return { amplitude: r.amplitude, rate: r.rate, r2: r.r2, fitted: like(s, r.fitted) };
  },
};

const integ: NodeDef = {
  kind: 'dsp.integrate', title: 'Integral', category: 'Signals', aliases: ['integrate', 'integral', 'area', 'trapezoid', 'cumulative'], glyph: '∫',
  inputs: [SIG, DT], outputs: [OUT, { id: 'total', label: 'total', type: F }], effects: 'pure',
  doc: 'Running integral by the trapezoid rule, starting at 0, with time in seconds from dt. The total is the last value: the area under the whole record.',
  evaluate: (i) => {
    const s = readSignal('Integral', i.x, i.dt);
    const y = integrate(s.y, s.dt);
    return { y: like(s, y), total: y.length ? y[y.length - 1] : 0 };
  },
};

const deriv: NodeDef = {
  kind: 'dsp.derivative', title: 'Derivative', category: 'Signals', aliases: ['derivative', 'differentiate', 'slope', 'rate of change', 'dx/dt'], glyph: 'd/dt',
  inputs: [SIG, DT], outputs: [OUT], effects: 'pure',
  doc: 'Rate of change per second: central differences inside the record and one-sided differences at the two ends.',
  evaluate: (i) => {
    const s = readSignal('Derivative', i.x, i.dt);
    return { y: like(s, derivative(s.y, s.dt)) };
  },
};

const interp: NodeDef<{ method: 'linear' | 'spline' }> = {
  kind: 'dsp.interpolate', title: 'Interpolate', category: 'Signals', aliases: ['interpolate', 'lookup', 'spline', 'table lookup'], glyph: 'interp',
  inputs: [{ id: 'x', label: 'x', type: FL }, { id: 'y', label: 'y', type: FL }, { id: 'xi', label: 'x to look up', type: FL }],
  outputs: [{ id: 'yi', label: 'y at x', type: FL }],
  config: z.object({ method: z.enum(['linear', 'spline']).default('linear') }), effects: 'pure',
  doc: 'Looks up y at new x values from a table of points with strictly increasing x, by straight lines or a natural cubic spline. A value outside the table gives NaN rather than a guess.',
  evaluate: (i, _c, cfg) => ({ yi: interpolate((i.x as number[]).map(Number), (i.y as number[]).map(Number), (i.xi as number[]).map(Number), cfg.method) }),
};

const resampleNode: NodeDef<{ newDt: number; method: 'linear' | 'spline' }> = {
  kind: 'dsp.resample', title: 'Resample', category: 'Signals', aliases: ['resample', 'upsample', 'downsample', 'decimate', 'change rate'], glyph: 'rs',
  inputs: [SIG, DT], outputs: [OUT],
  config: z.object({ newDt: z.number().positive().default(0.001), method: z.enum(['linear', 'spline']).default('linear') }), effects: 'pure',
  doc: 'Resamples to a new spacing newDt over the same time span by interpolation. It does not filter, so low-pass the signal first when reducing the rate to avoid aliasing.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Resample', i.x, i.dt);
    return { y: like(s, resample(s.y, s.dt, cfg.newDt, cfg.method), cfg.newDt) };
  },
};

const hist: NodeDef<{ bins: number; min?: number; max?: number }> = {
  kind: 'dsp.histogram', title: 'Histogram', category: 'Signals', aliases: ['histogram', 'distribution', 'bins', 'counts'], glyph: 'hist',
  inputs: [SIG], outputs: [{ id: 'counts', label: 'counts', type: IL }, { id: 'centers', label: 'bin centres', type: FL }],
  config: z.object({ bins: z.number().int().min(1).max(100000).default(10), min: z.number().optional(), max: z.number().optional() }), effects: 'pure',
  doc: 'Counts how many samples fall in each of bins equal-width bins. Without min and max the bins span the data; values outside a given range are not counted. The top edge belongs to the last bin.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Histogram', i.x);
    return histogram(s.y, cfg.bins, cfg.min, cfg.max);
  },
};

const rise: NodeDef<{ low: number; high: number }> = {
  kind: 'dsp.rise', title: 'Rise Time', category: 'Signals', aliases: ['rise time', 'edge', 'transition time', '10-90'], glyph: 'tr',
  inputs: [SIG, DT], outputs: [{ id: 'riseTime', label: 'rise time (s)', type: F }],
  config: z.object({ low: z.number().min(0).max(100).default(10), high: z.number().min(0).max(100).default(90) }), effects: 'pure',
  doc: 'Time the first rising edge takes to go from the low to the high percentage of the signal range (10% to 90% by default), with crossings interpolated between samples.',
  evaluate: (i, _c, cfg) => {
    const s = readSignal('Rise Time', i.x, i.dt);
    return { riseTime: riseTime(s.y, s.dt, cfg.low, cfg.high) };
  },
};

const freq: NodeDef = {
  kind: 'dsp.frequency', title: 'Frequency', category: 'Signals', aliases: ['frequency', 'period', 'zero crossing', 'counter'], glyph: 'Hz',
  inputs: [SIG, DT], outputs: [{ id: 'frequency', label: 'frequency (Hz)', type: F }, { id: 'period', label: 'period (s)', type: F }], effects: 'pure',
  doc: 'Frequency from rising crossings of the mid level (halfway between minimum and maximum), with hysteresis of 10% of the range against noise. Averages over every whole period in the record.',
  evaluate: (i) => {
    const s = readSignal('Frequency', i.x, i.dt);
    return frequency(s.y, s.dt);
  },
};

const duty: NodeDef = {
  kind: 'dsp.dutyCycle', title: 'Duty Cycle', category: 'Signals', aliases: ['duty cycle', 'pulse width', 'pwm', 'on time'], glyph: '%on',
  inputs: [SIG], outputs: [{ id: 'duty', label: 'duty cycle (%)', type: F }], effects: 'pure',
  doc: 'Percent of each period spent above the mid level, over all whole periods in the record. Needs at least two rising edges.',
  evaluate: (i) => ({ duty: dutyCycle(readSignal('Duty Cycle', i.x).y) }),
};

export function registerDsp(reg: NodeRegistry): void {
  for (const d of [window, butterworth, chebyshev, fir, movAvg, median, spectrum, thd, snr, peaks, fitLin, fitPolyNode, fitExpNode,
    integ, deriv, interp, resampleNode, hist, rise, freq, duty]) reg.register(d);
}

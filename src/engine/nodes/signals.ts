// Signal nodes: waveform generators (sine, square, triangle, sawtooth, noise), statistics and an FFT magnitude
// spectrum. The complex FFT, inverse FFT and phase spectrum are in analysis.ts.
import { z } from 'zod';
import type { Waveform } from '../../shared/types/datatype';
import type { NodeContext, NodeDef, NodeRegistry, PortDef } from '../registry';
import { mulberry32 } from '../random';
import { windowCoefficients, WINDOW_NAMES } from '../dsp/window';

const F = { k: 'f64' } as const;
const W = { k: 'waveform' } as const;
const MAX_SAMPLES = 16_000_000;

const num = (name: string, v: unknown): number => {
  const x = Number(v);
  if (!Number.isFinite(x)) throw new Error(`${name} must be a number.`);
  return x;
};

function count(v: unknown): number {
  const n = num('Sample count', v);
  if (!Number.isInteger(n) || n < 0 || n > MAX_SAMPLES) throw new Error(`Sample count must be a whole number from 0 to ${MAX_SAMPLES}, got ${n}.`);
  return n;
}
function rate(v: unknown): number {
  const fs = num('Sample rate', v);
  if (fs <= 0) throw new Error(`Sample rate must be above 0, got ${fs}.`);
  return fs;
}

const genInputs: PortDef[] = [
  { id: 'freq', label: 'frequency (Hz)', type: F },
  { id: 'amp', label: 'amplitude', type: F, optional: true, default: 1 },
  { id: 'phase', label: 'phase (deg)', type: F, optional: true, default: 0 },
  { id: 'n', label: 'samples', type: F },
  { id: 'fs', label: 'sample rate (S/s)', type: F },
];
const WAVE_OUT: PortDef = { id: 'wave', label: 'waveform', type: W };

function generate(ctx: NodeContext, i: Record<string, unknown>, f: (cycles: number, amp: number) => number): { wave: Waveform } {
  const n = count(i.n);
  const fs = rate(i.fs);
  const freq = num('Frequency', i.freq);
  const amp = num('Amplitude', i.amp ?? 1);
  const phase = num('Phase', i.phase ?? 0) / 360;   // in cycles
  const y = new Array<number>(n);
  for (let k = 0; k < n; k++) y[k] = f((freq * k) / fs + phase, amp);
  return { wave: { t0: ctx.clock.now(), dt: 1 / fs, y } };
}

const sine: NodeDef = {
  kind: 'sig.sine', title: 'Sine Wave', category: 'Signals', aliases: ['sine', 'sinusoid', 'tone', 'generate signal', 'waveform'], glyph: '~',
  inputs: genInputs, outputs: [WAVE_OUT], effects: 'pure',
  doc: 'Generates a sine wave of the given frequency, amplitude and starting phase in degrees. It makes n samples at the sample rate, and the waveform\'s dt is the reciprocal of that rate.',
  evaluate: (i, ctx) => generate(ctx, i, (cyc, amp) => amp * Math.sin(2 * Math.PI * cyc)),
};

const square: NodeDef<{ duty: number }> = {
  kind: 'sig.square', title: 'Square Wave', category: 'Signals', aliases: ['square', 'pulse', 'clock signal', 'generate signal'], glyph: 'sq',
  inputs: genInputs, outputs: [WAVE_OUT],
  config: z.object({ duty: z.number().min(0).max(1).default(0.5) }), effects: 'pure',
  doc: 'Generates a square wave that swings between plus and minus the amplitude. The duty setting is the share of each cycle spent high, 0.5 by default.',
  evaluate: (i, ctx, cfg) => generate(ctx, i, (cyc, amp) => {
    const frac = cyc - Math.floor(cyc);
    return frac < cfg.duty ? amp : -amp;
  }),
};

const triangle: NodeDef = {
  kind: 'sig.triangle', title: 'Triangle Wave', category: 'Signals', aliases: ['triangle', 'triangular', 'ramp up down', 'generate signal'], glyph: '/\\',
  inputs: genInputs, outputs: [WAVE_OUT], effects: 'pure',
  doc: 'Generates a triangle wave between plus and minus the amplitude. With phase 0 it starts at 0 rising, peaks at a quarter cycle, and reaches the minus peak at three quarters, like a sine of the same frequency.',
  evaluate: (i, ctx) => generate(ctx, i, (cyc, amp) => {
    const f = cyc - Math.floor(cyc);
    // 0 to 0.25 rises 0 to 1, 0.25 to 0.75 falls 1 to -1, 0.75 to 1 rises -1 to 0
    const v = f < 0.25 ? 4 * f : f < 0.75 ? 2 - 4 * f : 4 * f - 4;
    return amp * v;
  }),
};

const sawtooth: NodeDef = {
  kind: 'sig.sawtooth', title: 'Sawtooth Wave', category: 'Signals', aliases: ['sawtooth', 'saw', 'ramp', 'generate signal'], glyph: '/|',
  inputs: genInputs, outputs: [WAVE_OUT], effects: 'pure',
  doc: 'Generates a sawtooth wave that ramps from minus to plus the amplitude once per cycle. With phase 0 it starts at 0 halfway up the ramp, reaches plus the amplitude just before half a cycle, then drops to minus the amplitude.',
  evaluate: (i, ctx) => generate(ctx, i, (cyc, amp) => {
    const f = cyc + 0.5 - Math.floor(cyc + 0.5);
    return amp * (2 * f - 1);
  }),
};

const noise: NodeDef<{ shape: 'uniform' | 'gaussian' }> = {
  kind: 'sig.noise', title: 'Noise', category: 'Signals', aliases: ['noise', 'random signal', 'white noise', 'generate signal'], glyph: 'nz',
  inputs: [
    { id: 'amp', label: 'amplitude', type: F, optional: true, default: 1 },
    { id: 'n', label: 'samples', type: F }, { id: 'fs', label: 'sample rate (S/s)', type: F },
    { id: 'seed', label: 'seed', type: F, optional: true, default: 0 },
  ],
  outputs: [WAVE_OUT],
  config: z.object({ shape: z.enum(['uniform', 'gaussian']).default('uniform') }), effects: 'pure',
  doc: 'Generates noise. Uniform noise stays within plus and minus the amplitude; gaussian noise has the amplitude as its standard deviation. A nonzero seed always gives the same samples. A seed of 0 (the default) draws from the run\'s random source, so a run with a fixed seed repeats its noise too.',
  evaluate: (i, ctx, cfg) => {
    const n = count(i.n);
    const fs = rate(i.fs);
    const amp = num('Amplitude', i.amp ?? 1);
    const seed = Math.trunc(num('Seed', i.seed ?? 0));
    const rnd = seed === 0 ? () => ctx.random() : mulberry32(seed);
    const y = new Array<number>(n);
    for (let k = 0; k < n; k++) {
      if (cfg.shape === 'uniform') y[k] = amp * (2 * rnd() - 1);
      else y[k] = amp * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    }
    return { wave: { t0: ctx.clock.now(), dt: 1 / fs, y } };
  },
};

function samplesOf(v: unknown): number[] {
  if (Array.isArray(v)) return v.map(Number);
  if (v && typeof v === 'object' && Array.isArray((v as Waveform).y)) return (v as Waveform).y;
  throw new Error('Needs a waveform or a list of numbers.');
}

const stats: NodeDef = {
  kind: 'sig.stats', title: 'Signal Statistics', category: 'Signals', aliases: ['stats', 'rms', 'peak to peak', 'mean', 'statistics'], glyph: 'rms',
  inputs: [{ id: 'signal', label: 'signal', type: { any: true } }],
  outputs: [{ id: 'mean', label: 'mean', type: F }, { id: 'rms', label: 'RMS', type: F }, { id: 'pp', label: 'peak to peak', type: F },
    { id: 'min', label: 'min', type: F }, { id: 'max', label: 'max', type: F }], effects: 'pure',
  doc: 'Takes a waveform or a list of numbers and gives its mean, RMS, peak-to-peak, minimum and maximum. It needs at least one sample.',
  evaluate: (i) => {
    const y = samplesOf(i.signal);
    if (!y.length) throw new Error('Signal Statistics: no samples.');
    let sum = 0, sq = 0, min = Infinity, max = -Infinity;
    for (const v of y) { sum += v; sq += v * v; if (v < min) min = v; if (v > max) max = v; }
    return { mean: sum / y.length, rms: Math.sqrt(sq / y.length), pp: max - min, min, max };
  },
};

/** In-place iterative radix-2 FFT. */
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

const FFT_WINDOWS = ['none', ...WINDOW_NAMES.filter((w) => w !== 'rect')] as const;
const fft: NodeDef<{ window: (typeof FFT_WINDOWS)[number] }> = {
  kind: 'sig.fft', title: 'FFT Spectrum', category: 'Signals', aliases: ['fft', 'spectrum', 'frequency domain', 'magnitude'], glyph: 'fft',
  inputs: [{ id: 'signal', label: 'signal', type: { any: true } },
    { id: 'fs', label: 'sample rate (S/s)', type: F, optional: true, default: 1 }],
  outputs: [{ id: 'spectrum', label: 'spectrum', type: W }],
  config: z.object({ window: z.enum(FFT_WINDOWS).default('none') }), effects: 'pure',
  doc: 'Gives the single-sided magnitude spectrum of a waveform or a list. The input is zero-padded to a power of two, N, and the result has N/2 + 1 bins spaced fs/N apart, which is its dt. A sine of amplitude A shows a peak of height A. The window (none, hann, hamming, blackman or flattop) is divided out, so a windowed tone still shows A at its bin. A waveform supplies its own sample rate; for a list wire the sample rate input. For the complex result or the phase, use FFT (Complex) or Amplitude and Phase Spectrum.',
  evaluate: (i, _c, cfg) => {
    const sig = i.signal as Waveform | number[];
    const y = samplesOf(sig);
    if (!y.length) throw new Error('FFT Spectrum: no samples.');
    const fs = !Array.isArray(sig) && sig.dt > 0 ? 1 / sig.dt : rate(i.fs ?? 1);
    let N = 1;
    while (N < y.length) N <<= 1;
    N = Math.max(N, 2);
    const re = new Float64Array(N), im = new Float64Array(N);
    let wsum = 0;
    const win = cfg.window === 'none' ? null : windowCoefficients(cfg.window, y.length);
    for (let k = 0; k < y.length; k++) {
      const w = win ? win[k] : 1;
      re[k] = y[k] * w;
      wsum += w;
    }
    fftInPlace(re, im);
    const out = new Array<number>(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) {
      const mag = Math.hypot(re[k], im[k]) / wsum;
      out[k] = k === 0 || k === N / 2 ? mag : 2 * mag;
    }
    const t0 = !Array.isArray(sig) ? sig.t0 : 0;
    return { spectrum: { t0, dt: fs / N, y: out } satisfies Waveform };
  },
};

export function registerSignals(reg: NodeRegistry): void {
  for (const d of [sine, square, triangle, sawtooth, noise, stats, fft]) reg.register(d);
}

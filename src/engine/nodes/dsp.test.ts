import { describe, expect, it } from 'vitest';
import { resolvePorts } from '../registry';
import { tone } from '../dsp/test-signals';
import { run, testRegistry } from './test-helpers';

const F = { k: 'f64' } as const;
const W = { k: 'waveform' } as const;
const FL = { k: 'array', of: F } as const;
const wave = (y: number[], dt: number, t0 = 1_700_000_000_000) => ({ t0, dt, y });

const KINDS = `dsp.window dsp.butterworth dsp.chebyshev dsp.fir dsp.movingAverage dsp.median dsp.powerSpectrum dsp.thd dsp.snr dsp.peaks
dsp.fitLinear dsp.fitPoly dsp.fitExp dsp.integrate dsp.derivative dsp.interpolate dsp.resample dsp.histogram dsp.rise dsp.frequency dsp.dutyCycle`.split(/\s+/);

describe('dsp nodes: catalog', () => {
  it('registers every kind in Signals', () => {
    for (const k of KINDS) expect(testRegistry().get(k)?.category, k).toBe('Signals');
  });
  it('signal outputs follow the input type: waveform in, waveform out; list in, list out', () => {
    const def = testRegistry().get('dsp.butterworth')!;
    expect(resolvePorts(def, {}, { x: W })).toMatchObject({ outputs: [{ id: 'y', type: W }] });
    expect(resolvePorts(def, {}, { x: FL })).toMatchObject({ inputs: [{ id: 'x', type: FL }, { id: 'dt', type: F }], outputs: [{ id: 'y', type: FL }] });
    expect(resolvePorts(def, {}, {})).toEqual({ error: 'dsp.butterworth: input x needs a wire' });
    expect(resolvePorts(testRegistry().get('dsp.thd')!, {}, { x: W })).toMatchObject({ outputs: [{ id: 'thd', type: F }, { id: 'fundamental' }, { id: 'amplitude' }, { id: 'harmonics', type: FL }] });
  });
  it('refuses inputs that are not signals', () => {
    expect(() => run('dsp.integrate', { x: 'abc' })).toThrow(/Integral needs a waveform or a list of numbers/);
    expect(() => run('dsp.butterworth', { x: [1, 2], dt: 0 })).toThrow(/dt must be a positive number/);
  });
});

describe('dsp nodes: windows and filters', () => {
  it('dsp.window keeps t0 and dt and reports the coherent gain', () => {
    const out = run('dsp.window', { x: wave([1, 1, 1, 1], 0.5) }, { window: 'hann' });
    expect(out.y.t0).toBe(1_700_000_000_000);
    expect(out.y.dt).toBe(0.5);
    expect(out.y.y.map((v: number) => +v.toFixed(12))).toEqual([0, 0.5, 1, 0.5]);
    expect(out.cg).toBeCloseTo(0.5, 12);
    expect(run('dsp.window', { x: [2, 2] }, { window: 'rect' })).toEqual({ y: [2, 2], cg: 1 });
  });
  it('dsp.butterworth low-pass takes fs from the waveform dt', () => {
    const fs = 48000;
    const x = wave(tone(9600, fs, [{ f: 100, a: 1 }, { f: 10000, a: 1 }]), 1 / fs);
    const y = run('dsp.butterworth', { x }, { type: 'low', order: 4, cutoff: 1000 }).y;
    const tail: number[] = y.y.slice(4800);
    expect(Math.max(...tail.map(Math.abs))).toBeCloseTo(1, 2);
    // A 100 Hz unit sine moves at most 2 pi 100 / 48000 = 0.0131 per sample; any 10 kHz left over would move far more.
    expect(Math.max(...tail.slice(1).map((v, k) => Math.abs(v - tail[k])))).toBeLessThan(0.0135);
    expect(y.dt).toBe(1 / fs);
  });
  it('dsp.butterworth on a list uses the dt input, and checks the cutoff', () => {
    expect(() => run('dsp.butterworth', { x: [1, 2, 3], dt: 1 / 1000 }, { cutoff: 600 })).toThrow(/600 Hz must be below half the sample rate \(500 Hz\)/);
    expect(run('dsp.butterworth', { x: [0, 0, 0], dt: 1 / 1000 }, { cutoff: 100 }).y).toEqual([0, 0, 0]);
  });
  it('continuous mode carries filter memory between calls on the same node', () => {
    const x = Array.from({ length: 200 }, (_, i) => Math.sin(i / 5));
    const whole = run('dsp.chebyshev', { x, dt: 0.001 }, { cutoff: 50, order: 3 }).y;
    const state = {};
    const a = run('dsp.chebyshev', { x: x.slice(0, 120), dt: 0.001 }, { cutoff: 50, order: 3, continuous: true }, { state }).y;
    const b = run('dsp.chebyshev', { x: x.slice(120), dt: 0.001 }, { cutoff: 50, order: 3, continuous: true }, { state }).y;
    [...a, ...b].forEach((v, i) => expect(v).toBeCloseTo(whole[i], 12));
    const fresh = run('dsp.chebyshev', { x: x.slice(120), dt: 0.001 }, { cutoff: 50, order: 3 }, { state }).y;
    expect(fresh[0]).not.toBeCloseTo(b[0], 6);
  });
  it('dsp.fir outputs its taps and the filtered signal', () => {
    const out = run('dsp.fir', { x: new Array(80).fill(1), dt: 1 / 8000 }, { type: 'low', taps: 31, cutoff: 500 });
    expect(out.taps.length).toBe(31);
    expect(out.y[79]).toBeCloseTo(1, 12);
  });
  it('dsp.movingAverage and dsp.median', () => {
    expect(run('dsp.movingAverage', { x: [3, 3, 6, 6] }, { width: 2 }).y).toEqual([3, 3, 4.5, 6]);
    expect(run('dsp.median', { x: wave([0, 5, 0, 0], 1) }, { width: 3 }).y.y).toEqual([2.5, 0, 0, 0]);
  });
});

describe('dsp nodes: spectral', () => {
  it('dsp.powerSpectrum gives dB by default with df from dt', () => {
    const fs = 1000;
    const out = run('dsp.powerSpectrum', { x: wave(tone(1000, fs, [{ f: 100, a: Math.SQRT2 }]), 1 / fs) });
    expect(out.df).toBeCloseTo(1, 12);
    expect(out.spectrum[100]).toBeCloseTo(0, 6);
    expect(run('dsp.powerSpectrum', { x: tone(1000, fs, [{ f: 100, a: Math.SQRT2 }]), dt: 1 / fs }, { units: 'linear', window: 'flattop' }).spectrum[100]).toBeCloseTo(1, 6);
  });
  it('dsp.thd of a sine with a 1% 3rd harmonic is 1.00% ± 0.02', () => {
    const fs = 48000;
    const out = run('dsp.thd', { x: wave(tone(4800, fs, [{ f: 1000, a: 1 }, { f: 3000, a: 0.01 }]), 1 / fs) });
    expect(Math.abs(out.thd - 1)).toBeLessThanOrEqual(0.02);
    expect(out.fundamental).toBeCloseTo(1000, 3);
    expect(out.harmonics.length).toBe(9);
    expect(run('dsp.thd', { x: tone(4800, fs, [{ f: 1000, a: 1 }]), dt: 1 / fs }, { harmonics: 3 }).harmonics.length).toBe(2);
  });
  it('dsp.snr of a clean tone is very high', () => {
    const fs = 4096;
    expect(run('dsp.snr', { x: tone(4096, fs, [{ f: 200.5, a: 1 }]), dt: 1 / fs }).snr).toBeGreaterThan(140);
  });
  it('dsp.peaks gives sample locations, times and amplitudes', () => {
    const y = [0, 1, 3, 1, 0, 0, 2, 4, 2, 0];
    const out = run('dsp.peaks', { x: wave(y, 0.5) }, { threshold: 2, width: 3 });
    expect(out.locations).toEqual([2, 7]);
    expect(out.times).toEqual([1, 3.5]);
    expect(out.amplitudes).toEqual([3, 4]);
  });
});

describe('dsp nodes: fitting, calculus, measurements', () => {
  it('dsp.fitLinear of y=2x+1 gives slope 2, intercept 1, r² 1', () => {
    const x = [0, 1, 2, 3, 4];
    const out = run('dsp.fitLinear', { y: x.map((v) => 2 * v + 1), x });
    expect(out.slope).toBeCloseTo(2, 12);
    expect(out.intercept).toBeCloseTo(1, 12);
    expect(out.r2).toBeCloseTo(1, 12);
  });
  it('fit x defaults to time from the waveform start', () => {
    const out = run('dsp.fitLinear', { y: wave([1, 2, 3], 0.5) });
    expect(out.slope).toBeCloseTo(2, 12);
    expect(out.fitted.y).toEqual([1, 2, 3]);
    expect(run('dsp.fitLinear', { y: [5, 7, 9] }).slope).toBeCloseTo(2, 12);
  });
  it('dsp.fitPoly and dsp.fitExp', () => {
    const x = [-2, -1, 0, 1, 2];
    expect(run('dsp.fitPoly', { y: x.map((v) => v * v - 1), x }, { order: 2 }).coefficients.map((c: number) => +c.toFixed(9))).toEqual([-1, 0, 1]);
    const e = run('dsp.fitExp', { y: x.map((v) => 2 * Math.exp(0.5 * v)), x });
    expect(e.amplitude).toBeCloseTo(2, 9);
    expect(e.rate).toBeCloseTo(0.5, 9);
  });
  it('dsp.integrate keeps the waveform and gives the total', () => {
    const out = run('dsp.integrate', { x: wave([1, 1, 1, 1, 1], 0.25) });
    expect(out.y.y).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(out.total).toBe(1);
  });
  it('dsp.derivative, dsp.interpolate, dsp.resample', () => {
    expect(run('dsp.derivative', { x: [0, 1, 4, 9], dt: 1 }).y).toEqual([1, 2, 4, 5]);
    expect(run('dsp.interpolate', { x: [0, 10], y: [0, 100], xi: [2.5, 11] }).yi).toEqual([25, NaN]);
    const r = run('dsp.resample', { x: wave([0, 1, 2], 1, 5) }, { newDt: 0.5 });
    expect(r.y).toEqual({ t0: 5, dt: 0.5, y: [0, 0.5, 1, 1.5, 2] });
  });
  it('dsp.rise of an ideal 0-1 ramp over 1 ms is 0.8 ms', () => {
    const y = [0, 0, ...Array.from({ length: 101 }, (_, i) => i / 100), 1, 1];
    expect(run('dsp.rise', { x: wave(y, 1e-5) }).riseTime).toBeCloseTo(0.8e-3, 12);
  });
  it('dsp.frequency, dsp.dutyCycle, dsp.histogram', () => {
    const sq = Array.from({ length: 1000 }, (_, i) => (i % 50 < 10 ? 1 : 0));
    const f = run('dsp.frequency', { x: sq, dt: 1e-3 });
    expect(f.frequency).toBeCloseTo(20, 9);
    expect(f.period).toBeCloseTo(0.05, 12);
    expect(run('dsp.dutyCycle', { x: sq }).duty).toBeCloseTo(20, 9);
    expect(run('dsp.histogram', { x: [1, 2, 2, 3] }, { bins: 2 })).toEqual({ counts: [1, 3], centers: [1.5, 2.5] });
    expect(run('dsp.histogram', { x: [1, 2, 2, 3] }, { bins: 2, min: 0, max: 4 })).toEqual({ counts: [1, 3], centers: [1, 3] });
  });
});

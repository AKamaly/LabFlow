import { describe, expect, it } from 'vitest';
import { designIir, firDesign, firFilter, medianFilter, movingAverage, sosFilter, sosGainDb } from './filter';

const fs = 48000;

describe('IIR design (cascaded biquads, bilinear transform)', () => {
  it('4th-order low-pass at 1 kHz, fs 48 kHz: gain at 100 Hz within 0.1 dB of 0, at 10 kHz below -75 dB', () => {
    const sos = designIir('butterworth', { type: 'low', order: 4, cutoff: 1000, fs });
    expect(sos.length).toBe(2);
    expect(Math.abs(sosGainDb(sos, 100, fs))).toBeLessThan(0.1);
    expect(sosGainDb(sos, 10000, fs)).toBeLessThan(-75);
  });
  it('butterworth is -3.01 dB at the cutoff for every type', () => {
    for (const order of [1, 2, 3, 5, 8]) {
      expect(sosGainDb(designIir('butterworth', { type: 'low', order, cutoff: 2000, fs }), 2000, fs)).toBeCloseTo(-3.0103, 3);
      expect(sosGainDb(designIir('butterworth', { type: 'high', order, cutoff: 2000, fs }), 2000, fs)).toBeCloseTo(-3.0103, 3);
    }
    const bp = designIir('butterworth', { type: 'band', order: 3, cutoff: 1000, upperCutoff: 4000, fs });
    expect(bp.length).toBe(3);
    expect(sosGainDb(bp, 1000, fs)).toBeCloseTo(-3.0103, 3);
    expect(sosGainDb(bp, 4000, fs)).toBeCloseTo(-3.0103, 3);
    expect(Math.abs(sosGainDb(bp, 2000, fs))).toBeLessThan(0.2);
    expect(sosGainDb(bp, 100, fs)).toBeLessThan(-50);
    const bs = designIir('butterworth', { type: 'stop', order: 2, cutoff: 1000, upperCutoff: 4000, fs });
    expect(sosGainDb(bs, 1000, fs)).toBeCloseTo(-3.0103, 3);
    expect(sosGainDb(bs, 4000, fs)).toBeCloseTo(-3.0103, 3);
    expect(sosGainDb(bs, 2000, fs)).toBeLessThan(-20);
    expect(Math.abs(sosGainDb(bs, 50, fs))).toBeLessThan(0.05);
    expect(Math.abs(sosGainDb(bs, 20000, fs))).toBeLessThan(0.05);
  });
  it('high-pass rejects low frequencies and passes high ones', () => {
    const hp = designIir('butterworth', { type: 'high', order: 4, cutoff: 1000, fs });
    expect(sosGainDb(hp, 100, fs)).toBeLessThan(-75);
    expect(Math.abs(sosGainDb(hp, 10000, fs))).toBeLessThan(0.1);
  });
  it('chebyshev keeps the passband inside the ripple and is -ripple dB at the cutoff', () => {
    for (const order of [3, 4]) {
      const sos = designIir('chebyshev', { type: 'low', order, cutoff: 1000, fs, rippleDb: 1 });
      expect(sosGainDb(sos, 1000, fs)).toBeCloseTo(-1, 3);
      for (let f = 10; f < 1000; f += 10) {
        const g = sosGainDb(sos, f, fs);
        expect(g).toBeLessThanOrEqual(1e-6);
        expect(g).toBeGreaterThanOrEqual(-1 - 1e-6);
      }
      expect(sosGainDb(sos, 10000, fs)).toBeLessThan(-60);
    }
  });
  it('refuses cutoffs at or above half the sample rate', () => {
    expect(() => designIir('butterworth', { type: 'low', order: 2, cutoff: 30000, fs })).toThrow(/30000 Hz must be below half the sample rate \(24000 Hz\)/);
    expect(() => designIir('butterworth', { type: 'band', order: 2, cutoff: 3000, upperCutoff: 1000, fs })).toThrow(/upper cutoff/);
    expect(() => designIir('butterworth', { type: 'low', order: 9, cutoff: 100, fs })).toThrow(/order/);
  });
  it('filtering a sine matches the designed gain', () => {
    const sos = designIir('butterworth', { type: 'low', order: 4, cutoff: 1000, fs });
    const n = 9600;
    const tone = (f: number) => Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * f * i) / fs));
    const peak = (y: number[]) => Math.max(...y.slice(n / 2).map(Math.abs));
    expect(20 * Math.log10(peak(sosFilter(sos, tone(2000)).y))).toBeCloseTo(sosGainDb(sos, 2000, fs), 1);
  });
  it('continues from a saved state so a split record filters like one record', () => {
    const sos = designIir('butterworth', { type: 'low', order: 3, cutoff: 500, fs });
    const x = Array.from({ length: 400 }, (_, i) => Math.sin(i * 0.05) + (i % 7) * 0.1);
    const whole = sosFilter(sos, x).y;
    const a = sosFilter(sos, x.slice(0, 150));
    const b = sosFilter(sos, x.slice(150), a.state);
    const joined = [...a.y, ...b.y];
    joined.forEach((v, i) => expect(v).toBeCloseTo(whole[i], 12));
  });
});

describe('FIR, moving average, median', () => {
  it('window-method low-pass has unity DC gain and symmetric taps', () => {
    const h = firDesign({ type: 'low', taps: 51, cutoff: 1000, fs, window: 'hamming' });
    expect(h.length).toBe(51);
    expect(h.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    for (let i = 0; i < 51; i++) expect(h[i]).toBeCloseTo(h[50 - i], 14);
  });
  it('high-pass passes Nyquist with unity gain and needs odd taps', () => {
    const h = firDesign({ type: 'high', taps: 51, cutoff: 5000, fs, window: 'hamming' });
    expect(Math.abs(h.reduce((a, v, i) => a + v * (i % 2 ? -1 : 1), 0))).toBeCloseTo(1, 12);
    expect(h.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 2);
    expect(() => firDesign({ type: 'high', taps: 50, cutoff: 5000, fs, window: 'hamming' })).toThrow(/odd number of taps/);
  });
  it('FIR filtering of a constant settles to the DC gain', () => {
    const h = firDesign({ type: 'low', taps: 21, cutoff: 2000, fs, window: 'hann' });
    const y = firFilter(h, new Array(100).fill(2));
    expect(y[99]).toBeCloseTo(2, 12);
    expect(y.length).toBe(100);
  });
  it('moving average is causal and shrinks at the start', () => {
    expect(movingAverage([1, 2, 3, 4, 5], 3)).toEqual([1, 1.5, 2, 3, 4]);
  });
  it('median removes a spike', () => {
    expect(medianFilter([1, 1, 9, 1, 1, 2, 2], 3)).toEqual([1, 1, 1, 1, 1, 2, 2]);
  });
});

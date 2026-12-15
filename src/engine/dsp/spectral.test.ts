import { describe, expect, it } from 'vitest';
import { findPeaks, harmonicDistortion, powerSpectrum, signalToNoise } from './spectral';
import { gaussian, tone } from './test-signals';

describe('power spectrum', () => {
  it('a coherent sine of amplitude A shows A^2/2 in its bin (rect window)', () => {
    const fs = 1000;
    const { spectrum, df } = powerSpectrum(tone(1000, fs, [{ f: 50, a: 2 }]), 1 / fs, 'rect', 'linear');
    expect(df).toBeCloseTo(1, 12);
    expect(spectrum.length).toBe(501);
    expect(spectrum[50]).toBeCloseTo(2, 9);
    expect(spectrum[49]).toBeCloseTo(0, 9);
  });
  it('the window coherent gain is corrected, and dB is 10 log10 of power', () => {
    const fs = 1000;
    const x = tone(1000, fs, [{ f: 100, a: 1 }]);
    const lin = powerSpectrum(x, 1 / fs, 'hann', 'linear').spectrum;
    const db = powerSpectrum(x, 1 / fs, 'hann', 'dB').spectrum;
    expect(lin[100]).toBeCloseTo(0.5, 9);
    expect(db[100]).toBeCloseTo(10 * Math.log10(0.5), 9);
    expect(Number.isFinite(db[300])).toBe(true);
  });
  it('a DC level shows its full power in bin 0', () => {
    expect(powerSpectrum(new Array(64).fill(3), 1, 'rect', 'linear').spectrum[0]).toBeCloseTo(9, 12);
  });
});

describe('harmonic distortion', () => {
  it('THD of a sine with a 1% 3rd harmonic is 1.00% ± 0.02', () => {
    const fs = 48000;
    const coherent = harmonicDistortion(tone(4800, fs, [{ f: 1000, a: 1 }, { f: 3000, a: 0.01 }]), 1 / fs, 10);
    expect(Math.abs(coherent.thd - 1)).toBeLessThanOrEqual(0.02);
    expect(coherent.fundamental).toBeCloseTo(1000, 3);
    const off = harmonicDistortion(tone(4800, fs, [{ f: 1003.7, a: 1 }, { f: 3011.1, a: 0.01, phase: 0.4 }], 0.2), 1 / fs, 10);
    expect(Math.abs(off.thd - 1)).toBeLessThanOrEqual(0.02);
    expect(off.fundamental).toBeCloseTo(1003.7, 0);
    expect(off.amplitude).toBeCloseTo(1, 2);
    expect(off.harmonics.length).toBe(9);
    expect(off.harmonics[1]).toBeCloseTo(0.01, 3);
  });
  it('several harmonics add as root sum of squares', () => {
    const fs = 10000;
    const r = harmonicDistortion(tone(10000, fs, [{ f: 100, a: 1 }, { f: 200, a: 0.03 }, { f: 500, a: 0.04 }]), 1 / fs, 10);
    expect(r.thd).toBeCloseTo(5, 2);
  });
  it('stops at Nyquist and at the harmonic limit', () => {
    const fs = 10000;
    const r = harmonicDistortion(tone(10000, fs, [{ f: 1500, a: 1 }]), 1 / fs, 10);
    expect(r.harmonics.length).toBe(2);
    expect(harmonicDistortion(tone(10000, fs, [{ f: 100, a: 1 }]), 1 / fs, 4).harmonics.length).toBe(3);
  });
  it('refuses a record with too few periods', () => {
    expect(() => harmonicDistortion(tone(100, 1000, [{ f: 20, a: 1 }]), 1 / 1000, 10)).toThrow(/more periods/);
  });
});

describe('signal to noise', () => {
  it('a unit sine in noise of sigma 0.01 has an SNR near 37 dB', () => {
    const fs = 8192;
    const n = 8192;
    const s = tone(n, fs, [{ f: 1000.3, a: 1 }]);
    const w = gaussian(n, 0.01, 7);
    const r = signalToNoise(s.map((v, i) => v + w[i]), 1 / fs, 10);
    expect(Math.abs(r.snr - 36.99)).toBeLessThan(0.3);
    expect(r.sinad).toBeLessThanOrEqual(r.snr + 1e-9);
  });
  it('SINAD counts harmonics as noise, SNR does not', () => {
    const fs = 8192;
    const s = tone(8192, fs, [{ f: 500, a: 1 }, { f: 1000, a: 0.1 }]);
    const w = gaussian(8192, 0.001, 3);
    const r = signalToNoise(s.map((v, i) => v + w[i]), 1 / fs, 10);
    expect(r.sinad).toBeCloseTo(20, 0);
    expect(r.snr).toBeGreaterThan(50);
  });
});

describe('peaks', () => {
  it('finds peaks above the threshold with sub-sample location', () => {
    const y = Array.from({ length: 200 }, (_, i) => Math.exp(-((i - 50.3) ** 2) / 20) + 0.5 * Math.exp(-((i - 140) ** 2) / 20));
    const p = findPeaks(y, 0.3, 3);
    expect(p.locations.length).toBe(2);
    expect(p.locations[0]).toBeCloseTo(50.3, 1);
    expect(p.amplitudes[0]).toBeCloseTo(1, 2);
    expect(p.locations[1]).toBeCloseTo(140, 6);
    expect(findPeaks(y, 0.6, 3).locations.length).toBe(1);
  });
  it('width ignores ripples narrower than the window', () => {
    const y = [0, 1, 0.9, 0.95, 0.2, 0, 0];
    expect(findPeaks(y, 0.1, 1).locations.length).toBe(2);
    expect(findPeaks(y, 0.1, 5).locations.length).toBe(1);
  });
  it('a flat top counts once', () => {
    expect(findPeaks([0, 2, 2, 2, 0], 1, 3).locations).toEqual([2]);
  });
});

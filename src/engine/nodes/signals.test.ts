import { describe, expect, it } from 'vitest';
import { FakeClock } from '../registry';
import { run } from './test-helpers';

describe('signal nodes', () => {
  it('sine amp 2 over 10 whole periods has RMS 2/sqrt2', () => {
    const w = run('sig.sine', { freq: 100, amp: 2, phase: 0, n: 1000, fs: 10000 }, {}, { clock: new FakeClock(5) }).wave;
    expect(w.dt).toBeCloseTo(1e-4, 15);
    expect(w.t0).toBe(5);
    expect(w.y).toHaveLength(1000);
    const s = run('sig.stats', { signal: w });
    expect(Math.abs(s.rms - 2 / Math.SQRT2)).toBeLessThan(1e-9);
    expect(Math.abs(s.mean)).toBeLessThan(1e-9);
    expect(s.pp).toBeCloseTo(4, 2);
  });
  it('sine phase 90 starts at amp', () => {
    expect(run('sig.sine', { freq: 1, amp: 3, phase: 90, n: 4, fs: 4 }).wave.y[0]).toBeCloseTo(3, 12);
  });
  it('square swings between plus and minus amp', () => {
    const y = run('sig.square', { freq: 1, amp: 2, phase: 0, n: 8, fs: 8 }).wave.y;
    expect(y).toEqual([2, 2, 2, 2, -2, -2, -2, -2]);
  });
  it('noise is seeded and bounded', () => {
    const a = run('sig.noise', { amp: 0.5, n: 200, fs: 1000, seed: 42 }).wave.y;
    const b = run('sig.noise', { amp: 0.5, n: 200, fs: 1000, seed: 42 }).wave.y;
    const c = run('sig.noise', { amp: 0.5, n: 200, fs: 1000, seed: 43 }).wave.y;
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(Math.max(...a.map(Math.abs))).toBeLessThanOrEqual(0.5);
  });
  it('stats accepts a plain list', () => {
    expect(run('sig.stats', { signal: [1, 2, 3, 4] })).toEqual({ mean: 2.5, rms: Math.sqrt(7.5), pp: 3, min: 1, max: 4 });
  });
  it('stats of an empty list is an error', () => {
    expect(() => run('sig.stats', { signal: [] })).toThrow(/no samples/i);
  });
  it('FFT of a 1 kHz sine at 100 kS/s, N 1024, peaks near 1 kHz with amplitude about 1', () => {
    const wave = run('sig.sine', { freq: 1000, amp: 1, phase: 0, n: 1024, fs: 100000 }).wave;
    const sp = run('sig.fft', { signal: wave }).spectrum;
    expect(sp.dt).toBeCloseTo(100000 / 1024, 9);
    expect(sp.y).toHaveLength(513);
    const peak = sp.y.indexOf(Math.max(...sp.y));
    expect(peak).toBe(Math.round(1000 / sp.dt));
    expect(sp.y[peak]).toBeGreaterThan(0.9);
  });
  it('FFT zero-pads to a power of two and applies a Hann window', () => {
    const wave = run('sig.sine', { freq: 1000, amp: 1, phase: 0, n: 1000, fs: 100000 }).wave;
    const sp = run('sig.fft', { signal: wave }, { window: 'hann' }).spectrum;
    expect(sp.dt).toBeCloseTo(100000 / 1024, 9);
    expect(sp.y.indexOf(Math.max(...sp.y))).toBe(10);
  });
  it('FFT of a list uses the fs input', () => {
    const y = Array.from({ length: 64 }, (_, i) => Math.sin((2 * Math.PI * 8 * i) / 64));
    const sp = run('sig.fft', { signal: y, fs: 64 }).spectrum;
    expect(sp.y.indexOf(Math.max(...sp.y))).toBe(8);
    expect(sp.dt).toBe(1);
  });
  it('bad inputs throw plainly', () => {
    expect(() => run('sig.sine', { freq: 1, amp: 1, phase: 0, n: 10, fs: 0 })).toThrow(/sample rate/i);
    expect(() => run('sig.sine', { freq: 1, amp: 1, phase: 0, n: -1, fs: 10 })).toThrow(/count/i);
  });
});

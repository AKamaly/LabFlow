import { describe, expect, it } from 'vitest';
import { run } from './test-helpers';

const N = 64;
const FS = 640;
// A sine of amplitude 2 at 30 Hz: exactly 3 cycles in 64 samples at 640 S/s (bin 3, df = 10 Hz).
const sine = Array.from({ length: N }, (_, t) => 2 * Math.sin((2 * Math.PI * 3 * t) / N));
const cosine = Array.from({ length: N }, (_, t) => Math.cos((2 * Math.PI * 5 * t) / N));

describe('FFT (Complex) and Inverse FFT', () => {
  it('a sine of amplitude A over whole cycles gives -i A N / 2 at its bin and its mirror', () => {
    const { spectrum, df } = run('sig.fftComplex', { x: { t0: 0, dt: 1 / FS, y: sine } });
    expect(df).toBeCloseTo(10, 12);
    expect(spectrum).toHaveLength(N);
    expect(spectrum[3].re).toBeCloseTo(0, 9);
    expect(spectrum[3].im).toBeCloseTo(-2 * N / 2, 9);
    expect(spectrum[N - 3].im).toBeCloseTo(2 * N / 2, 9);
    for (const k of [0, 1, 2, 4, 10, 32]) expect(Math.hypot(spectrum[k].re, spectrum[k].im)).toBeLessThan(1e-9);
  });
  it('shift puts 0 Hz in the middle', () => {
    const { spectrum } = run('sig.fftComplex', { x: [1, 1, 1, 1] }, { shift: true });
    expect(spectrum.map((c: { re: number }) => c.re)).toEqual([0, 0, 4, 0]);
  });
  it('Inverse FFT of FFT (Complex) gives the samples back, any length', () => {
    const x = [3, -1, 4, 1, -5, 9, 2];
    const { spectrum } = run('sig.fftComplex', { x });
    const back = run('sig.ifft', { spectrum });
    back.x.forEach((v: number, k: number) => expect(v).toBeCloseTo(x[k], 12));
    back.complex.forEach((c: { im: number }) => expect(c.im).toBeCloseTo(0, 12));
  });
  it('a list of complex numbers goes in too', () => {
    const { spectrum } = run('sig.fftComplex', { x: [{ re: 1, im: 1 }, { re: 0, im: 0 }] });
    expect(spectrum).toEqual([{ re: 1, im: 1 }, { re: 1, im: 1 }]);
  });
});

describe('Amplitude and Phase Spectrum', () => {
  it('a sine shows its amplitude and -90 degrees, a cosine 0 degrees', () => {
    const s = run('sig.ampPhase', { x: { t0: 0, dt: 1 / FS, y: sine } }, { units: 'degrees' });
    expect(s.df).toBeCloseTo(10, 12);
    expect(s.amplitude.dt).toBeCloseTo(10, 12);
    expect(s.amplitude.y).toHaveLength(N / 2 + 1);
    expect(s.amplitude.y[3]).toBeCloseTo(2, 9);
    expect(s.phase.y[3]).toBeCloseTo(-90, 6);
    const c = run('sig.ampPhase', { x: cosine }, { scale: 'rms' });
    expect(c.amplitude.y[5]).toBeCloseTo(Math.SQRT1_2, 9);
    expect(c.phase.y[5]).toBeCloseTo(0, 9);
  });
  it('a flat top window keeps a tone between bins close to its amplitude', () => {
    const y = Array.from({ length: 1024 }, (_, t) => 3 * Math.sin((2 * Math.PI * 100.5 * t) / 1024));
    const s = run('sig.ampPhase', { x: y }, { window: 'flattop' });
    expect(Math.max(...s.amplitude.y)).toBeCloseTo(3, 2);
  });
});

describe('correlation, convolution and Bessel nodes', () => {
  it('Cross Correlation and Auto Correlation', () => {
    expect(run('sig.xcorr', { x: [1, 2, 3], y: [0, 1, 0.5] })).toEqual({ r: [0.5, 2, 3.5, 3, 0], lags: [-2, -1, 0, 1, 2] });
    expect(run('sig.autocorr', { x: { t0: 0, dt: 1, y: [1, 2, 3] } })).toEqual({ r: [3, 8, 14, 8, 3], lags: [-2, -1, 0, 1, 2] });
  });
  it('Convolution and Deconvolution', () => {
    expect(run('sig.convolve', { x: [1, 2, 3], h: [0, 1, 0.5] })).toEqual({ y: [0, 1, 2.5, 4, 1.5] });
    const d = run('sig.deconvolve', { y: [0, 1, 2.5, 4, 1.5], h: [1, 0.5] });
    expect(d.x).toEqual([0, 1, 2, 3]);
    expect(d.remainder.every((v: number) => Math.abs(v) < 1e-12)).toBe(true);
  });
  it('Bessel Filter passes DC and cuts far above the cutoff', () => {
    const y = Array.from({ length: 4000 }, (_, t) => 1 + Math.sin((2 * Math.PI * 2000 * t) / 10000));
    const out = run('dsp.bessel', { x: y, dt: 1e-4 }, { cutoff: 100, order: 4 }).y as number[];
    const tail = out.slice(3000);
    expect(Math.max(...tail)).toBeCloseTo(1, 3);
    expect(Math.min(...tail)).toBeCloseTo(1, 3);
  });
});

describe('signal generators', () => {
  it('Triangle Wave and Sawtooth Wave at quarter cycles', () => {
    const tri = run('sig.triangle', { freq: 1, amp: 2, n: 9, fs: 8 }).wave.y as number[];
    [0, 1, 2, 1, 0, -1, -2, -1, 0].forEach((v, k) => expect(tri[k]).toBeCloseTo(v, 12));
    const saw = run('sig.sawtooth', { freq: 1, amp: 1, n: 8, fs: 8 }).wave.y as number[];
    [0, 0.25, 0.5, 0.75, -1, -0.75, -0.5, -0.25].forEach((v, k) => expect(saw[k]).toBeCloseTo(v, 12));
  });
  it('FFT Spectrum takes the other windows and keeps a bin-centred tone at its amplitude', () => {
    for (const window of ['hamming', 'blackman', 'flattop']) {
      const { spectrum } = run('sig.fft', { signal: sine, fs: FS }, { window });
      expect(spectrum.y[3]).toBeCloseTo(2, 6);
    }
  });
});

describe('linear algebra nodes', () => {
  it('Matrix Multiply takes a matrix or a vector', () => {
    expect(run('la.matMul', { a: [[1, 2], [3, 4]], b: [[5, 6], [7, 8]] })).toEqual({ value: [[19, 22], [43, 50]] });
    expect(run('la.matMul', { a: [[1, 2], [3, 4]], b: [1, 1] })).toEqual({ value: [3, 7] });
    expect(() => run('la.matMul', { a: [[1, 2], [3]], b: [1, 1] })).toThrow(/not rectangular/);
  });
  it('Inverse Matrix, Determinant and Dot Product', () => {
    const inv = run('la.inverse', { a: [[4, 7], [2, 6]] }).value as number[][];
    [[0.6, -0.7], [-0.2, 0.4]].forEach((row, i) => row.forEach((v, j) => expect(inv[i][j]).toBeCloseTo(v, 12)));
    expect(run('la.det', { a: [[4, 7], [2, 6]] }).value).toBeCloseTo(10, 12);
    expect(run('la.dot', { x: [1, 2, 3], y: [4, 5, 6] })).toEqual({ value: 32 });
  });
  it('Solve Linear Equations: square exactly, overdetermined by least squares', () => {
    const x = run('la.solve', { a: [[2, 1], [1, 3]], b: [3, 5] }).x as number[];
    expect(x[0]).toBeCloseTo(0.8, 12);
    expect(x[1]).toBeCloseTo(1.4, 12);
    // y = 1 + 2t through four exact points
    const ls = run('la.solve', { a: [[1, 0], [1, 1], [1, 2], [1, 3]], b: [1, 3, 5, 7] }).x as number[];
    expect(ls[0]).toBeCloseTo(1, 12);
    expect(ls[1]).toBeCloseTo(2, 12);
    expect(() => run('la.solve', { a: [[1, 2, 3]], b: [1] })).toThrow(/fewer rows/);
    expect(() => run('la.solve', { a: [[1, 2], [2, 4]], b: [1, 2] })).toThrow(/singular/);
  });
});

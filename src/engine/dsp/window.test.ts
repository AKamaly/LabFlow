import { describe, expect, it } from 'vitest';
import { coherentGain, windowCoefficients, WINDOW_NAMES } from './window';

describe('windows', () => {
  it('periodic windows have coherent gain equal to their first coefficient', () => {
    const want: Record<string, number> = { rect: 1, hann: 0.5, hamming: 0.54, blackman: 0.42, flattop: 0.21557895 };
    for (const name of WINDOW_NAMES) expect(coherentGain(windowCoefficients(name, 1000)), name).toBeCloseTo(want[name], 9);
  });
  it('hann is zero at the start and one in the middle', () => {
    const w = windowCoefficients('hann', 8);
    expect(w[0]).toBeCloseTo(0, 12);
    expect(w[4]).toBeCloseTo(1, 12);
  });
  it('symmetric windows mirror end to end', () => {
    const w = windowCoefficients('blackman', 11, true);
    for (let i = 0; i < 11; i++) expect(w[i]).toBeCloseTo(w[10 - i], 12);
    expect(w[5]).toBeCloseTo(1, 12);
  });
  it('refuses an unknown window', () => {
    expect(() => windowCoefficients('kaiser' as never, 8)).toThrow(/Unknown window "kaiser"/);
  });
});

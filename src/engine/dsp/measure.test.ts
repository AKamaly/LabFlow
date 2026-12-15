import { describe, expect, it } from 'vitest';
import { dutyCycle, frequency, histogram, riseTime } from './measure';
import { tone } from './test-signals';

describe('measurements', () => {
  it('rise time of an ideal 0-1 ramp over 1 ms is 0.8 ms', () => {
    const dt = 1e-5;
    const y = [...new Array(50).fill(0), ...Array.from({ length: 101 }, (_, i) => i / 100), ...new Array(50).fill(1)];
    expect(riseTime(y, dt, 10, 90)).toBeCloseTo(0.8e-3, 12);
    expect(riseTime(y, dt, 20, 80)).toBeCloseTo(0.6e-3, 12);
  });
  it('rise time refuses a signal that never rises', () => {
    expect(() => riseTime([1, 1, 1], 1, 10, 90)).toThrow(/no rising edge/);
    expect(() => riseTime([1, 0.5, 0], 1, 10, 90)).toThrow(/no rising edge/);
  });
  it('frequency by mid-level crossings', () => {
    const fs = 10000;
    expect(frequency(tone(10000, fs, [{ f: 50.37, a: 2 }], 1), 1 / fs).frequency).toBeCloseTo(50.37, 3);
    expect(() => frequency([0, 1, 0], 1)).toThrow(/two rising crossings/);
  });
  it('duty cycle of a 25% square wave', () => {
    const y = Array.from({ length: 1000 }, (_, i) => (i % 100 < 25 ? 5 : 0));
    const r = dutyCycle(y);
    expect(r).toBeCloseTo(25, 6);
  });
  it('histogram counts with the max value in the last bin', () => {
    const r = histogram([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5);
    expect(r.counts).toEqual([2, 2, 2, 2, 3]);
    expect(r.centers).toEqual([1, 3, 5, 7, 9]);
    const fixed = histogram([-1, 0.5, 1.5, 99], 2, 0, 2);
    expect(fixed.counts).toEqual([1, 1]);
    expect(histogram([4, 4, 4], 3).counts).toEqual([0, 3, 0]);
    expect(() => histogram([1], 0)).toThrow(/at least 1 bin/);
  });
});

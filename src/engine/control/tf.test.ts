import { describe, expect, it } from 'vitest';
import { newTfState, plant1Step, tfStep } from './tf';

describe('transfer functions', () => {
  it('plant1 is the exact step response of K/(tau s + 1)', () => {
    let y = 0;
    for (let k = 0; k < 50; k++) y = plant1Step(y, 1, 3, 0.2, 0.01);
    expect(y).toBeCloseTo(3 * (1 - Math.exp(-0.5 / 0.2)), 12);
  });
  it('tf in z matches plant1 one step later', () => {
    const a = Math.exp(-0.1 / 0.5);
    const st = newTfState();
    let y = 0;
    const plant: number[] = [];
    const tf: number[] = [];
    for (let k = 0; k < 20; k++) {
      const u = Math.sin(k);
      y = plant1Step(y, u, 2, 0.5, 0.1);
      plant.push(y);
      tf.push(tfStep([2 * (1 - a)], [1, -a], st, u));
    }
    for (let k = 0; k < 19; k++) expect(tf[k + 1]).toBeCloseTo(plant[k], 12);
    expect(tf[0]).toBe(0);
  });
  it('equal-length num and den act in z^-1 (an averaging FIR)', () => {
    const st = newTfState();
    expect([1, 1, 1].map((u) => tfStep([0.5, 0.5], [1, 0], st, u))).toEqual([0.5, 1, 1]);
  });
  it('refuses a non-causal or empty transfer function', () => {
    expect(() => tfStep([1, 0, 0], [1, 0], newTfState(), 1)).toThrow(/not causal/);
    expect(() => tfStep([1], [0, 1], newTfState(), 1)).toThrow(/first den coefficient/);
    expect(() => tfStep([], [1], newTfState(), 1)).toThrow(/num/);
  });
});

import { describe, expect, it } from 'vitest';
import { newPidState, pidStep } from './pid';
import { plant1Step } from './tf';

const P = { kp: 1.2, ki: 2, kd: 0, dt: 0.01, outMin: -100, outMax: 100 };

describe('pidStep', () => {
  it('PID on plant1 (K=2, tau=0.5 s) settles to setpoint 1 within 2% by 5 s with kp=1.2, ki=2, kd=0', () => {
    const st = newPidState();
    let y = 0;
    for (let k = 1; k <= 1000; k++) {
      const u = pidStep(st, 1, y, P);
      y = plant1Step(y, u, 2, 0.5, P.dt);
      if (k * P.dt >= 5) expect(Math.abs(y - 1), `t=${k * P.dt}`).toBeLessThanOrEqual(0.02);
    }
  });
  it('output stays inside limits and the integral does not wind up', () => {
    const st = newPidState();
    const lim = { kp: 1, ki: 1, kd: 0, dt: 0.1, outMin: -5, outMax: 5 };
    for (let k = 0; k < 1000; k++) expect(pidStep(st, 10, 0, lim)).toBe(5);
    expect(st.integral).toBeLessThanOrEqual(5);
    // With wind-up the integral would be near 1000 and the output would stay pinned at +5.
    expect(pidStep(st, -1, 0, lim)).toBeLessThan(0);
  });
  it('derivative acts on the measurement, so a setpoint step gives no kick', () => {
    const st = newPidState();
    const d = { kp: 0, ki: 0, kd: 1, dt: 0.1, outMin: -100, outMax: 100 };
    expect(pidStep(st, 0, 0, d)).toBe(0);
    expect(pidStep(st, 50, 0, d)).toBe(0);
    expect(pidStep(st, 50, 1, d)).toBeCloseTo(-10, 12);
  });
});

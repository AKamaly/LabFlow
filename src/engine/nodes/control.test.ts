import { describe, expect, it } from 'vitest';
import { run, testRegistry } from './test-helpers';

const KINDS = 'ctl.pid ctl.ramp ctl.limit ctl.lowPass1 ctl.onOff ctl.tf ctl.plant1'.split(' ');

function loop(dt: number, seconds: number, gains: { kp: number; ki: number; kd: number }, limits = {}) {
  const pid = {};
  const plant = {};
  let y = 0;
  const trace: { t: number; y: number; u: number }[] = [];
  for (let k = 1; k <= Math.round(seconds / dt); k++) {
    const u = run('ctl.pid', { setpoint: 1, measured: y, ...gains, dt }, limits, { state: pid }).output;
    y = run('ctl.plant1', { u, K: 2, tau: 0.5, dt }, {}, { state: plant }).y;
    trace.push({ t: k * dt, y, u });
  }
  return trace;
}

describe('control nodes', () => {
  it('registers every kind', () => {
    for (const k of KINDS) expect(testRegistry().get(k), k).toBeTruthy();
  });
  it('PID on plant1 (K=2, tau=0.5 s) settles to setpoint 1 within 2% by 5 s with kp=1.2, ki=2, kd=0', () => {
    const trace = loop(0.01, 10, { kp: 1.2, ki: 2, kd: 0 });
    for (const p of trace.filter((s) => s.t >= 5 - 1e-9)) expect(Math.abs(p.y - 1), `t=${p.t}`).toBeLessThanOrEqual(0.02);
  });
  it('output stays inside limits and the integral does not wind up', () => {
    const trace = loop(0.01, 10, { kp: 5, ki: 20, kd: 0 }, { outMin: 0, outMax: 0.6 });
    for (const p of trace) {
      expect(p.u).toBeGreaterThanOrEqual(0);
      expect(p.u).toBeLessThanOrEqual(0.6);
    }
    // Held saturated for 50 s, then the setpoint drops: without wind-up the output leaves the limit at once.
    const pid = {};
    for (let k = 0; k < 500; k++) run('ctl.pid', { setpoint: 10, measured: 0, kp: 1, ki: 1, dt: 0.1 }, { outMin: -5, outMax: 5 }, { state: pid });
    expect(run('ctl.pid', { setpoint: -1, measured: 0, kp: 1, ki: 1, dt: 0.1 }, { outMin: -5, outMax: 5 }, { state: pid }).output).toBeLessThan(0);
  });
  it('reset clears the state', () => {
    const pid = {};
    const step = (reset = false) => run('ctl.pid', { setpoint: 1, measured: 0, kp: 0, ki: 1, dt: 1, reset }, {}, { state: pid }).output;
    expect(step()).toBe(1);
    expect(step()).toBe(2);
    expect(step(true)).toBe(1);
    const plant = {};
    run('ctl.plant1', { u: 1, K: 1, tau: 1, dt: 1 }, {}, { state: plant });
    expect(run('ctl.plant1', { u: 0, reset: true, y0: 0.25, K: 1, tau: 1, dt: 1 }, {}, { state: plant }).y).toBeCloseTo(0.25 * Math.exp(-1), 12);
  });
  it('separate state objects keep instances apart', () => {
    const a = {};
    const b = {};
    run('ctl.pid', { setpoint: 1, measured: 0, kp: 0, ki: 1, dt: 1 }, {}, { state: a });
    expect(run('ctl.pid', { setpoint: 1, measured: 0, kp: 0, ki: 1, dt: 1 }, {}, { state: b }).output).toBe(1);
  });
  it('refuses bad limits and dt', () => {
    expect(() => run('ctl.pid', { setpoint: 1, measured: 0 }, { outMin: 5, outMax: 1 })).toThrow(/outMin/);
    expect(() => run('ctl.pid', { setpoint: 1, measured: 0, dt: 0 }, {}, { state: {} })).toThrow(/dt must be a positive number/);
  });
  it('ctl.ramp moves toward the target at the rate and reports done', () => {
    const s = {};
    const r = (target: number) => run('ctl.ramp', { target, rate: 2, dt: 0.5, initial: 0 }, {}, { state: s });
    expect(r(3)).toEqual({ value: 1, done: false });
    expect(r(3)).toEqual({ value: 2, done: false });
    expect(r(3)).toEqual({ value: 3, done: true });
    expect(r(2.5)).toEqual({ value: 2.5, done: true });
  });
  it('ctl.limit follows the input with separate rise and fall rates', () => {
    const s = {};
    const l = (x: number) => run('ctl.limit', { x, rise: 1, fall: 4, dt: 1 }, {}, { state: s }).y;
    expect([l(0), l(10), l(10), l(-10), l(-10)]).toEqual([0, 1, 2, -2, -6]);
  });
  it('ctl.lowPass1 starts at the input and then lags it', () => {
    const s = {};
    const f = (x: number) => run('ctl.lowPass1', { x, tau: 1, dt: 1 }, {}, { state: s }).y;
    expect(f(2)).toBe(2);
    expect(f(0)).toBeCloseTo(2 * Math.exp(-1), 12);
  });
  it('ctl.onOff switches with hysteresis, heating or cooling', () => {
    const s = {};
    const h = (pv: number) => run('ctl.onOff', { measured: pv, setpoint: 50, hysteresis: 2 }, {}, { state: s }).on;
    expect([h(50), h(49.5), h(48.5), h(50), h(51), h(51.5), h(50)]).toEqual([false, false, true, true, true, false, false]);
    const c = {};
    const cool = (pv: number) => run('ctl.onOff', { measured: pv, setpoint: 50, hysteresis: 2 }, { action: 'cool' }, { state: c }).on;
    expect([cool(52), cool(50), cool(48)]).toEqual([true, true, false]);
  });
  it('ctl.tf runs a difference equation from num and den in z', () => {
    const s = {};
    const out = [1, 0, 0, 0].map((u) => run('ctl.tf', { u }, { num: [1], den: [1, -0.5] }, { state: s }).y);
    expect(out).toEqual([0, 1, 0.5, 0.25]);
    expect(() => run('ctl.tf', { u: 1 }, { num: [1, 2, 3], den: [1] }, { state: {} })).toThrow(/not causal/);
  });
});

// Control and plant simulation nodes. Each keeps its memory per node instance and call path (ctx.state),
// so a loop that calls them once per iteration builds a discrete-time controller or simulation.
import { z } from 'zod';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { lowPass1Step, onOffStep, rampStep, rateLimitStep } from '../control/blocks';
import { newPidState, pidStep, type PidState } from '../control/pid';
import { checkDt, slot } from '../control/state';
import { newTfState, plant1Step, tfStep, type TfState } from '../control/tf';

const F = { k: 'f64' } as const;
const B = { k: 'bool' } as const;
const num = (id: string, label: string, dflt?: number): PortDef => ({ id, label, type: F, ...(dflt === undefined ? {} : { optional: true, default: dflt }) });
const DT = num('dt', 'dt (s)', 0.1);
const RESET: PortDef = { id: 'reset', label: 'reset', type: B, optional: true, default: false };
const n = (v: unknown, d: number) => (v === undefined || v === null ? d : Number(v));

const pid: NodeDef<{ outMin: number; outMax: number }> = {
  kind: 'ctl.pid', title: 'PID', category: 'Signals', aliases: ['pid', 'controller', 'closed loop', 'regulator', 'pi'], glyph: 'PID',
  inputs: [num('setpoint', 'setpoint'), num('measured', 'measured'), num('kp', 'kp', 1), num('ki', 'ki (1/s)', 0), num('kd', 'kd (s)', 0), DT, RESET],
  outputs: [{ id: 'output', label: 'output', type: F }],
  config: z.object({ outMin: z.number().default(-100), outMax: z.number().default(100) })
    .refine((c) => c.outMin < c.outMax, { message: 'outMin must be below outMax' }),
  effects: 'pure',
  doc: 'Discrete PID controller in parallel form, called once per loop iteration of dt seconds. The derivative acts on the measurement, so a setpoint step gives no kick. The output is clamped to outMin and outMax, and the integral stops growing while the output is saturated (anti-windup). Reset clears the integral and the derivative history.',
  evaluate: (i, ctx, cfg) => {
    const dt = n(i.dt, 0.1);
    checkDt('PID', dt);
    const st = slot<PidState>(ctx, 'pid', newPidState, i.reset === true);
    const output = pidStep(st, Number(i.setpoint), Number(i.measured), { kp: n(i.kp, 1), ki: n(i.ki, 0), kd: n(i.kd, 0), dt, outMin: cfg.outMin, outMax: cfg.outMax });
    return { output };
  },
};

const ramp: NodeDef = {
  kind: 'ctl.ramp', title: 'Setpoint Ramp', category: 'Signals', aliases: ['ramp', 'setpoint ramp', 'soft start', 'slew'], glyph: 'ramp',
  inputs: [num('target', 'target'), num('rate', 'rate (units/s)', 1), DT, num('initial', 'start value', 0), RESET],
  outputs: [{ id: 'value', label: 'setpoint', type: F }, { id: 'done', label: 'at target', type: B }], effects: 'pure',
  doc: 'Moves a setpoint toward the target at a fixed rate in units per second, one step of dt per call. It starts from the start value on the first call and after reset. At target turns true once the setpoint has arrived.',
  evaluate: (i, ctx) => {
    const dt = n(i.dt, 0.1);
    checkDt('Setpoint Ramp', dt);
    const st = slot(ctx, 'ramp', () => ({ value: n(i.initial, 0) }), i.reset === true);
    const target = Number(i.target);
    st.value = rampStep(st.value, target, n(i.rate, 1), dt);
    return { value: st.value, done: st.value === target };
  },
};

const limit: NodeDef = {
  kind: 'ctl.limit', title: 'Rate Limiter', category: 'Signals', aliases: ['rate limit', 'slew limit', 'rate limiter'], glyph: 'lim',
  inputs: [num('x', 'input'), num('rise', 'rise rate (units/s)', 1), num('fall', 'fall rate (units/s)', 1), DT, RESET],
  outputs: [{ id: 'y', label: 'output', type: F }], effects: 'pure',
  doc: 'Follows the input, but changes by at most the rise rate going up and the fall rate going down, in units per second. The first call and a reset pass the input straight through.',
  evaluate: (i, ctx) => {
    const dt = n(i.dt, 0.1);
    checkDt('Rate Limiter', dt);
    const x = Number(i.x);
    const st = slot<{ y: number | null }>(ctx, 'limit', () => ({ y: null }), i.reset === true);
    st.y = st.y === null ? x : rateLimitStep(st.y, x, n(i.rise, 1), n(i.fall, 1), dt);
    return { y: st.y };
  },
};

const lowPass1: NodeDef = {
  kind: 'ctl.lowPass1', title: 'First-Order Low-Pass', category: 'Signals', aliases: ['low pass', 'lag', 'first order', 'smoothing', 'rc filter'], glyph: 'lag',
  inputs: [num('x', 'input'), num('tau', 'time constant (s)', 1), DT, RESET], outputs: [{ id: 'y', label: 'output', type: F }], effects: 'pure',
  doc: 'First-order lag with time constant tau, one step of dt per call: after one tau a step has covered 63% of the way. The first call and a reset start at the input, so there is no startup jump.',
  evaluate: (i, ctx) => {
    const dt = n(i.dt, 0.1);
    checkDt('First-Order Low-Pass', dt);
    const x = Number(i.x);
    const st = slot<{ y: number | null }>(ctx, 'lp1', () => ({ y: null }), i.reset === true);
    st.y = st.y === null ? x : lowPass1Step(st.y, x, n(i.tau, 1), dt);
    return { y: st.y };
  },
};

const onOff: NodeDef<{ action: 'heat' | 'cool' }> = {
  kind: 'ctl.onOff', title: 'On/Off Control', category: 'Signals', aliases: ['on off', 'bang bang', 'thermostat', 'hysteresis'], glyph: 'on',
  inputs: [num('measured', 'measured'), num('setpoint', 'setpoint'), num('hysteresis', 'hysteresis band', 1), RESET],
  outputs: [{ id: 'on', label: 'on', type: B }],
  config: z.object({ action: z.enum(['heat', 'cool']).default('heat') }), effects: 'pure',
  doc: 'On/off control with a hysteresis band centred on the setpoint. Heating turns on below the band and off above it; cooling does the opposite. Inside the band the output holds its last state, which starts off.',
  evaluate: (i, ctx, cfg) => {
    const st = slot(ctx, 'onoff', () => ({ on: false }), i.reset === true);
    st.on = onOffStep(st.on, Number(i.measured), Number(i.setpoint), n(i.hysteresis, 1), cfg.action);
    return { on: st.on };
  },
};

const tf: NodeDef<{ num: number[]; den: number[] }> = {
  kind: 'ctl.tf', title: 'Transfer Function', category: 'Signals', aliases: ['transfer function', 'discrete system', 'difference equation', 'z transform', 'iir'], glyph: 'H(z)',
  inputs: [num('u', 'input'), RESET], outputs: [{ id: 'y', label: 'output', type: F }],
  config: z.object({ num: z.array(z.number()).min(1).default([1]), den: z.array(z.number()).min(1).default([1]) }), effects: 'pure',
  doc: 'Discrete transfer function num(z) / den(z), coefficients in descending powers of z, one sample per call. A num shorter than den adds delay, so num [1] with den [1, -0.5] gives y[k] = 0.5 y[k-1] + u[k-1]. Reset clears the history.',
  evaluate: (i, ctx, cfg) => {
    const st = slot<TfState>(ctx, 'tf', newTfState, i.reset === true);
    return { y: tfStep(cfg.num, cfg.den, st, Number(i.u)) };
  },
};

const plant1: NodeDef = {
  kind: 'ctl.plant1', title: 'First-Order Plant', category: 'Signals', aliases: ['plant', 'simulate', 'first order system', 'process model', 'simulation'], glyph: 'G(s)',
  inputs: [num('u', 'drive'), num('K', 'gain K', 1), num('tau', 'time constant (s)', 1), DT, num('y0', 'start value', 0), RESET],
  outputs: [{ id: 'y', label: 'output', type: F }], effects: 'pure',
  doc: 'Simulates the plant K / (tau s + 1): the drive is held for dt and the output is the exact value at the end of that step. Wire it to a PID inside a loop to try a controller without hardware. It starts at the start value on the first call and after reset.',
  evaluate: (i, ctx) => {
    const dt = n(i.dt, 0.1);
    checkDt('First-Order Plant', dt);
    const st = slot(ctx, 'plant1', () => ({ y: n(i.y0, 0) }), i.reset === true);
    st.y = plant1Step(st.y, Number(i.u), n(i.K, 1), n(i.tau, 1), dt);
    return { y: st.y };
  },
};

export function registerControl(reg: NodeRegistry): void {
  for (const d of [pid, ramp, limit, lowPass1, onOff, tf, plant1]) reg.register(d);
}

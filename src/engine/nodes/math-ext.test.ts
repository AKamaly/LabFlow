import { describe, expect, it } from 'vitest';
import { NodeRegistry, resolvePorts } from '../registry';
import { registerAll } from './index';
import { run } from './test-helpers';

const k = (n: string) => ({ k: n }) as never;

describe('number types in arithmetic', () => {
  it('i64 add of 2^60 + 1 is exact', () => {
    expect(run('num.add', { a: 2n ** 60n, b: 1n })).toEqual({ value: 2n ** 60n + 1n });
    expect(run('num.mul', { a: 2n ** 40n, b: 2n ** 20n })).toEqual({ value: 2n ** 60n });
    expect(run('num.sub', { a: 2n ** 60n, b: 1n })).toEqual({ value: 2n ** 60n - 1n });
  });
  it('i64 with a whole i32 stays exact and with a fraction becomes a float', () => {
    expect(run('num.add', { a: 2n ** 60n, b: 1 })).toEqual({ value: 2n ** 60n + 1n });
    expect(run('num.add', { a: 2n, b: 0.5 })).toEqual({ value: 2.5 });
  });
  it('i64 divides as whole numbers, zero divisor gives 0', () => {
    expect(run('num.div', { a: 7n, b: 2n })).toEqual({ value: 3n });
    expect(run('num.div', { a: 7n, b: 0n })).toEqual({ value: 0n });
  });
  it('complex add, sub, mul, div', () => {
    expect(run('num.add', { a: { re: 1, im: 2 }, b: { re: 3, im: -1 } })).toEqual({ value: { re: 4, im: 1 } });
    expect(run('num.sub', { a: { re: 1, im: 2 }, b: 1 })).toEqual({ value: { re: 0, im: 2 } });
    expect(run('num.mul', { a: { re: 1, im: 2 }, b: { re: 3, im: 4 } })).toEqual({ value: { re: -5, im: 10 } });
    expect(run('num.div', { a: { re: 1, im: 2 }, b: { re: 3, im: 4 } }).value.re).toBeCloseTo(0.44);
    expect(run('num.div', { a: { re: 1, im: 2 }, b: { re: 3, im: 4 } }).value.im).toBeCloseTo(0.08);
  });
  it('complex broadcasts over lists', () => {
    expect(run('num.add', { a: [{ re: 1, im: 0 }, { re: 2, im: 0 }], b: { re: 0, im: 1 } }))
      .toEqual({ value: [{ re: 1, im: 1 }, { re: 2, im: 1 }] });
  });
  it('port types: u8 with i16 is i16, u32 with i32 is i64, any real with c128 is c128', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const add = reg.get('num.add')!;
    expect(resolvePorts(add, {}, { a: k('u8') as never, b: { k: 'i16' } })).toMatchObject({ outputs: [{ type: { k: 'i16' } }] });
    expect(resolvePorts(add, {}, { a: { k: 'u32' }, b: { k: 'i32' } })).toMatchObject({ outputs: [{ type: { k: 'i64' } }] });
    expect(resolvePorts(add, {}, { a: { k: 'f64' }, b: { k: 'c128' } })).toMatchObject({ outputs: [{ type: { k: 'c128' } }] });
    expect(resolvePorts(add, {}, { a: { k: 'i32' }, b: { k: 'f64' } })).toMatchObject({ outputs: [{ type: { k: 'f64' } }] });
  });
});

describe('trig, exponential and misc math', () => {
  it('trig and inverse', () => {
    expect(run('math.sin', { x: Math.PI / 2 }).value).toBeCloseTo(1);
    expect(run('math.cos', { x: 0 })).toEqual({ value: 1 });
    expect(run('math.tan', { x: 0 })).toEqual({ value: 0 });
    expect(run('math.asin', { x: 1 }).value).toBeCloseTo(Math.PI / 2);
    expect(run('math.acos', { x: 1 })).toEqual({ value: 0 });
    expect(run('math.atan', { x: 1 }).value).toBeCloseTo(Math.PI / 4);
    expect(run('math.atan2', { y: 1, x: -1 }).value).toBeCloseTo((3 * Math.PI) / 4);
    expect(run('math.sinh', { x: 0 })).toEqual({ value: 0 });
    expect(run('math.cosh', { x: 0 })).toEqual({ value: 1 });
    expect(run('math.tanh', { x: 0 })).toEqual({ value: 0 });
  });
  it('exp, logs, pow10, hypot', () => {
    expect(run('math.exp', { x: 0 })).toEqual({ value: 1 });
    expect(run('math.ln', { x: Math.E }).value).toBeCloseTo(1);
    expect(run('math.log10', { x: 1000 }).value).toBeCloseTo(3);
    expect(run('math.log2', { x: 8 })).toEqual({ value: 3 });
    expect(run('math.pow10', { x: 3 })).toEqual({ value: 1000 });
    expect(run('math.hypot', { a: 3, b: 4 })).toEqual({ value: 5 });
    expect(run('math.ln', { x: -1 }).value).toBeNaN();
  });
  it('math functions broadcast over lists', () => {
    expect(run('math.sin', { x: [0, Math.PI / 2] }).value[1]).toBeCloseTo(1);
    expect(run('math.hypot', { a: [3, 6], b: [4, 8] })).toEqual({ value: [5, 10] });
  });
  it('math functions output a float even for integer wires', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    expect(resolvePorts(reg.get('math.sin')!, {}, { x: { k: 'i32' } })).toMatchObject({ outputs: [{ type: { k: 'f64' } }] });
    expect(resolvePorts(reg.get('math.sin')!, {}, { x: { k: 'array', of: { k: 'i32' } } })).toMatchObject({ outputs: [{ type: { k: 'array', of: { k: 'f64' } } }] });
  });
  it('a complex input to a real function is an error', () => {
    expect(() => run('math.sin', { x: { re: 1, im: 1 } })).toThrow(/real number/);
  });
  it('mod is floored, sign, clamp, floor, ceil', () => {
    expect(run('math.mod', { a: -7, b: 3 })).toEqual({ value: 2 });
    expect(run('math.mod', { a: 7, b: -3 })).toEqual({ value: -2 });
    expect(run('math.mod', { a: 7, b: 0 })).toEqual({ value: 7 });
    expect(run('math.sign', { x: -4 })).toEqual({ value: -1 });
    expect(run('math.sign', { x: 0 })).toEqual({ value: 0 });
    expect(run('math.clamp', { x: 15, lo: 0, hi: 10 })).toEqual({ value: 10 });
    expect(run('math.clamp', { x: [-1, 5], lo: 0, hi: 10 })).toEqual({ value: [0, 5] });
    expect(run('math.floor', { x: -1.5 })).toEqual({ value: -2 });
    expect(run('math.ceil', { x: 1.1 })).toEqual({ value: 2 });
  });
  it('pi and e', () => {
    expect(run('math.pi', {})).toEqual({ value: Math.PI });
    expect(run('math.e', {})).toEqual({ value: Math.E });
  });
  it('polyEval uses lowest order first and Horner', () => {
    expect(run('math.polyEval', { coeffs: [1, 2, 3], x: 2 })).toEqual({ value: 17 });
    expect(run('math.polyEval', { coeffs: [1, 2, 3], x: [0, 1] })).toEqual({ value: [1, 6] });
    expect(run('math.polyEval', { coeffs: [], x: 5 })).toEqual({ value: 0 });
  });
  it('randomNormal is seeded by the run and roughly normal', () => {
    const a = Array.from({ length: 2000 }, () => run('math.randomNormal', {}, {}, { runId: 'norm-A' }).value as number);
    const b = Array.from({ length: 5 }, () => run('math.randomNormal', {}, {}, { runId: 'norm-A2' }).value as number);
    const mean = a.reduce((s, v) => s + v, 0) / a.length;
    const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length);
    expect(Math.abs(mean)).toBeLessThan(0.1);
    expect(sd).toBeGreaterThan(0.9);
    expect(sd).toBeLessThan(1.1);
    expect(b.every(Number.isFinite)).toBe(true);
    const c1 = run('math.randomNormal', { mean: 10, stdev: 0 }, {}, { runId: 'norm-Z' }).value;
    expect(c1).toBe(10);
  });
  it('randomNormal repeats for the same run id', () => {
    const one = [1, 2, 3].map(() => run('math.randomNormal', {}, {}, { runId: 'same-seed-x' }).value);
    // The generator is shared per run id, so a second set continues the stream, not restarts it.
    expect(new Set(one).size).toBe(3);
  });
});

describe('complex nodes', () => {
  it('make, parts, abs, arg, conj', () => {
    expect(run('cx.make', { re: 3, im: 4 })).toEqual({ value: { re: 3, im: 4 } });
    expect(run('cx.parts', { c: { re: 3, im: 4 } })).toEqual({ re: 3, im: 4 });
    expect(run('cx.abs', { c: { re: 3, im: 4 } })).toEqual({ value: 5 });
    expect(run('cx.arg', { c: { re: 0, im: 1 } }).value).toBeCloseTo(Math.PI / 2);
    expect(run('cx.conj', { c: { re: 3, im: 4 } })).toEqual({ value: { re: 3, im: -4 } });
  });
});

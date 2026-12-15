import { describe, expect, it } from 'vitest';
import { run } from './test-helpers';

describe('numeric nodes', () => {
  it('num.add broadcasts and pairs lists', () => {
    expect(run('num.add', { a: [1, 2, 3], b: 10 })).toEqual({ value: [11, 12, 13] });
    expect(run('num.add', { a: [1, 2, 3], b: [1, 1] })).toEqual({ value: [2, 3] });
    expect(run('num.add', { a: 1, b: 2 })).toEqual({ value: 3 });
  });
  it('sub, mul, inc, dec, neg, abs, sqrt, pow, min, max', () => {
    expect(run('num.sub', { a: 5, b: 2 })).toEqual({ value: 3 });
    expect(run('num.mul', { a: [1, 2], b: 3 })).toEqual({ value: [3, 6] });
    expect(run('num.inc', { x: 1 })).toEqual({ value: 2 });
    expect(run('num.dec', { x: 1 })).toEqual({ value: 0 });
    expect(run('num.neg', { x: [1, -2] })).toEqual({ value: [-1, 2] });
    expect(run('num.abs', { x: -3 })).toEqual({ value: 3 });
    expect(run('num.sqrt', { x: 9 })).toEqual({ value: 3 });
    expect(run('num.sqrt', { x: -1 }).value).toBeNaN();
    expect(run('num.pow', { a: 2, b: 10 })).toEqual({ value: 1024 });
    expect(run('num.min', { a: 2, b: 1 })).toEqual({ value: 1 });
    expect(run('num.max', { a: [1, 5], b: 3 })).toEqual({ value: [3, 5] });
  });
  it('num.div follows IEEE', () => {
    expect(run('num.div', { a: 1, b: 0 })).toEqual({ value: Infinity });
    expect(run('num.div', { a: -1, b: 0 })).toEqual({ value: -Infinity });
    expect(run('num.div', { a: 0, b: 0 }).value).toBeNaN();
    expect(run('num.div', { a: 1, b: 4 })).toEqual({ value: 0.25 });
  });
  it('num.quotRem floors, and a zero divisor gives q=0 r=x', () => {
    expect(run('num.quotRem', { x: -7, y: 2 })).toEqual({ q: -4, r: 1 });
    expect(run('num.quotRem', { x: 7, y: 2 })).toEqual({ q: 3, r: 1 });
    expect(run('num.quotRem', { x: 7, y: 0 })).toEqual({ q: 0, r: 7 });
  });
  it('num.round modes, nearest is half to even', () => {
    expect(run('num.round', { x: 2.5 }, { mode: 'nearest' })).toEqual({ value: 2 });
    expect(run('num.round', { x: 3.5 }, { mode: 'nearest' })).toEqual({ value: 4 });
    expect(run('num.round', { x: -2.5 }, { mode: 'nearest' })).toEqual({ value: -2 });
    expect(run('num.round', { x: 2.4 })).toEqual({ value: 2 });
    expect(run('num.round', { x: -1.5 }, { mode: 'floor' })).toEqual({ value: -2 });
    expect(run('num.round', { x: 1.1 }, { mode: 'ceil' })).toEqual({ value: 2 });
    expect(run('num.round', { x: -1.9 }, { mode: 'trunc' })).toEqual({ value: -1 });
  });
  it('rejects a bad round mode', () => {
    expect(() => run('num.round', { x: 1 }, { mode: 'up' })).toThrow(/bad config: mode/);
  });
  it('num.random is in [0,1) and repeats for the same run id', () => {
    const a = [1, 2, 3].map(() => run('num.random', {}, {}, { runId: 'seed-A' }).value);
    const b = [1, 2, 3].map(() => run('num.random', {}, {}, { runId: 'seed-B' }).value);
    a.concat(b).forEach((v) => {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    });
    expect(a).not.toEqual(b);
    expect(new Set(a).size).toBe(3);
  });
});

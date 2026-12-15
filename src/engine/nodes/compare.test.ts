import { describe, expect, it } from 'vitest';
import { run } from './test-helpers';

describe('compare nodes', () => {
  it('element-wise on lists', () => {
    expect(run('cmp.gt', { a: [1, 5], b: 3 })).toEqual({ value: [false, true] });
    expect(run('cmp.le', { a: [1, 5], b: [1, 4] })).toEqual({ value: [true, false] });
  });
  it('scalars', () => {
    expect(run('cmp.eq', { a: 'x', b: 'x' })).toEqual({ value: true });
    expect(run('cmp.ne', { a: 1, b: 2 })).toEqual({ value: true });
    expect(run('cmp.ge', { a: 2, b: 2 })).toEqual({ value: true });
    expect(run('cmp.lt', { a: 2, b: 2 })).toEqual({ value: false });
    expect(run('cmp.eq', { a: [1, 2], b: [1, 3] })).toEqual({ value: [true, false] });
  });
  it('cmp.inRange', () => {
    expect(run('cmp.inRange', { lo: 3.135, x: 3.3, hi: 3.465 })).toEqual({ inRange: true, coerced: 3.3 });
    expect(run('cmp.inRange', { lo: 1, x: 5, hi: 3 })).toEqual({ inRange: false, coerced: 3 });
    expect(run('cmp.inRange', { lo: 1, x: 0, hi: 3 })).toEqual({ inRange: false, coerced: 1 });
  });
  it('cmp.inRange inclusivity', () => {
    const at = (inclusive: string, x: number) => run('cmp.inRange', { lo: 1, x, hi: 3 }, { inclusive }).inRange;
    expect([at('both', 1), at('both', 3)]).toEqual([true, true]);
    expect([at('low', 1), at('low', 3)]).toEqual([true, false]);
    expect([at('high', 1), at('high', 3)]).toEqual([false, true]);
    expect([at('none', 1), at('none', 3), at('none', 2)]).toEqual([false, false, true]);
  });
  it('cmp.select', () => {
    expect(run('cmp.select', { s: true, t: 1, f: 2 })).toEqual({ value: 1 });
    expect(run('cmp.select', { s: false, t: 'a', f: 'b' })).toEqual({ value: 'b' });
  });
});

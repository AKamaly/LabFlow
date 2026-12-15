import { describe, expect, it } from 'vitest';
import { run } from './test-helpers';

describe('logic nodes', () => {
  it('truth tables', () => {
    expect(run('bool.xor', { a: true, b: true })).toEqual({ value: false });
    expect(run('bool.xor', { a: true, b: false })).toEqual({ value: true });
    expect(run('bool.and', { a: true, b: false })).toEqual({ value: false });
    expect(run('bool.and', { a: true, b: true })).toEqual({ value: true });
    expect(run('bool.or', { a: false, b: false })).toEqual({ value: false });
    expect(run('bool.or', { a: false, b: true })).toEqual({ value: true });
    expect(run('bool.not', { a: true })).toEqual({ value: false });
  });
  it('works element by element on lists', () => {
    expect(run('bool.and', { a: [true, false], b: true })).toEqual({ value: [true, false] });
    expect(run('bool.not', { a: [true, false] })).toEqual({ value: [false, true] });
  });
});

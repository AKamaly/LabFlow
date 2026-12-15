import { describe, expect, it } from 'vitest';
import { resolvePorts } from '../registry';
import { run, testRegistry } from './test-helpers';

describe('list nodes', () => {
  it('arr.index out of range gives the type default', () => {
    expect(run('arr.index', { arr: [1, 2], index: 5 })).toEqual({ value: 0 });
    expect(run('arr.index', { arr: ['a'], index: -1 })).toEqual({ value: '' });
    expect(run('arr.index', { arr: [7, 8], index: 1 })).toEqual({ value: 8 });
    // Empty list: the output is left unset, and the scheduler fills the compiled element type's default.
    expect(run('arr.index', { arr: [], index: 0 })).toEqual({});
  });
  it('arr.build nests or concatenates', () => {
    expect(run('arr.build', { in0: 1, in1: 2 })).toEqual({ arr: [1, 2] });
    expect(run('arr.build', { in0: [1], in1: [2, 3], in2: 4 }, { count: 3, concat: true })).toEqual({ arr: [1, 2, 3, 4] });
    expect(run('arr.build', { in0: [1], in1: [2] })).toEqual({ arr: [[1], [2]] });
  });
  it('arr.build resolves its output type', () => {
    const def = testRegistry().get('arr.build')!;
    const f64 = { k: 'f64' } as const;
    expect(resolvePorts(def, {}, { in0: f64, in1: f64 })).toMatchObject({ outputs: [{ type: { k: 'array', of: f64 } }] });
    expect(resolvePorts(def, { concat: true }, { in0: { k: 'array', of: f64 }, in1: { k: 'array', of: f64 } }))
      .toMatchObject({ outputs: [{ type: { k: 'array', of: f64 } }] });
  });
  it('arr.subset clamps', () => {
    expect(run('arr.subset', { arr: [1, 2, 3, 4], index: 1, length: 2 })).toEqual({ sub: [2, 3] });
    expect(run('arr.subset', { arr: [1, 2, 3], index: 2, length: 10 })).toEqual({ sub: [3] });
    expect(run('arr.subset', { arr: [1, 2, 3], index: 9, length: 1 })).toEqual({ sub: [] });
  });
  it('length, init, insert, delete', () => {
    expect(run('arr.length', { arr: [1, 2, 3] })).toEqual({ value: 3 });
    expect(run('arr.init', { element: 0, size: 3 })).toEqual({ arr: [0, 0, 0] });
    expect(run('arr.insert', { arr: [1, 3], element: 2, index: 1 })).toEqual({ arr: [1, 2, 3] });
    expect(run('arr.insert', { arr: [1, 2], element: 3 })).toEqual({ arr: [1, 2, 3] });
    expect(run('arr.delete', { arr: [1, 2, 3, 4], index: 1, length: 2 })).toEqual({ arr: [1, 4], deleted: [2, 3] });
    expect(run('arr.delete', { arr: [1, 2, 3], index: 2 })).toEqual({ arr: [1, 2], deleted: [3] });
  });
  it('sort and reverse do not change the input', () => {
    const src = [3, 1, 2];
    expect(run('arr.sort', { arr: src })).toEqual({ arr: [1, 2, 3] });
    expect(run('arr.reverse', { arr: src })).toEqual({ arr: [2, 1, 3] });
    expect(src).toEqual([3, 1, 2]);
    expect(run('arr.sort', { arr: [10, 9, 100] })).toEqual({ arr: [9, 10, 100] });
    expect(run('arr.sort', { arr: ['b', 'a'] })).toEqual({ arr: ['a', 'b'] });
  });
  it('statistics', () => {
    expect(run('arr.minMax', { arr: [3, 1, 4, 1, 5] })).toEqual({ min: 1, max: 5, minIndex: 1, maxIndex: 4 });
    expect(run('arr.minMax', { arr: [] }).min).toBeNaN();
    expect(run('arr.sum', { arr: [1, 2, 3] })).toEqual({ value: 6 });
    expect(run('arr.sum', { arr: [] })).toEqual({ value: 0 });
    expect(run('arr.mean', { arr: [1, 2, 3] })).toEqual({ value: 2 });
    expect(run('arr.mean', { arr: [] }).value).toBeNaN();
    expect(run('arr.stdev', { arr: [2, 4, 4, 4, 5, 5, 7, 9] }).value).toBeCloseTo(2.138, 3);
    expect(run('arr.stdev', { arr: [] }).value).toBeNaN();
  });
});

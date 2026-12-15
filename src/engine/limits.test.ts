// Runaway lists and texts fail with a plain error before they run the engine out of memory.
import { afterEach, describe, expect, it } from 'vitest';
import { compile } from './compile';
import { checkListLength, elementCount, LIMITS, MAX_LIST_LENGTH, MAX_TEXT_LENGTH } from './limits';
import { run as runNode } from './nodes/test-helpers';
import { run } from './scheduler';
import { F64, I32, arr, fakeRegistry, ProgramBuilder, memIO, within } from './test-fixtures';

const saved = { ...LIMITS };
afterEach(() => Object.assign(LIMITS, saved));

describe('limits', () => {
  it('are 134,217,728 list elements and 16,777,216 characters', () => {
    expect(MAX_LIST_LENGTH).toBe(134_217_728);
    expect(MAX_TEXT_LENGTH).toBe(16_777_216);
    expect(() => checkListLength(MAX_LIST_LENGTH, 'X')).not.toThrow();
    expect(() => checkListLength(MAX_LIST_LENGTH + 1, 'X')).toThrow('X would make a list of 134,217,729 elements, more than the limit of 134,217,728.');
    expect(elementCount(5)).toBe(1);
    expect(elementCount([[1, 2], [3]])).toBe(5);
  });

  it('Initialize List refuses a size past the limit before it allocates', () => {
    expect(() => runNode('arr.init', { element: 0, size: 1e9 })).toThrow(/Initialize List would make a list of 1,000,000,000 elements/);
    expect(() => runNode('arr.init', { element: 0, size: Infinity })).toThrow(/Initialize List/);
    // Nested: 20,000 copies of a 20,000-element list is 400 million values.
    expect(() => runNode('arr.init', { element: new Array(20_000).fill(0), size: 20_000 })).toThrow(/400,020,000 elements|400,000,000 elements/);
    expect(runNode('arr.init', { element: 1, size: 3 }).arr).toEqual([1, 1, 1]);
  });

  it('Build List (concat), Insert Into List, Join Text and Join List stop at the limit', () => {
    LIMITS.list = 5;
    LIMITS.text = 5;
    expect(runNode('arr.build', { in0: [1, 2], in1: [3, 4, 5] }, { concat: true }).arr).toEqual([1, 2, 3, 4, 5]);
    expect(() => runNode('arr.build', { in0: [1, 2, 3], in1: [4, 5, 6] }, { concat: true })).toThrow(/Build List would make a list of 6 elements/);
    expect(() => runNode('arr.insert', { arr: [1, 2, 3, 4, 5], element: 6 })).toThrow(/Insert Into List would make a list of 6/);
    expect(runNode('str.concat', { in0: 'ab', in1: 'cde' }).value).toBe('abcde');
    expect(() => runNode('str.concat', { in0: 'abc', in1: 'def' })).toThrow(/Join Text would make a text of 6 characters/);
    expect(() => runNode('str.join', { parts: ['ab', 'cd'], sep: ', ' })).toThrow(/Join List would make a text of 6 characters/);
  });

  it('a while loop that collects without end fails with a plain error at the limit, not out of memory', async () => {
    LIMITS.list = 5000;
    const doc = new ProgramBuilder().indicator('is', arr(I32))
      .struct('W', 'loop.while', { tunnels: [{ id: 'o', dir: 'out', mode: 'index' }] }, [
        (f) => f.const('never', F64, 1e15).node('ge', 'cmp.ge')
          .wire('@in.i', 'ge.x').wire('never.value', 'ge.y').wire('ge.result', '@out.stop').wire('@in.i', '@out.tun:o'),
      ])
      .wire('W.tun:o', 'is.value').doc;
    const r = compile('/p/main.lfp', () => doc, fakeRegistry());
    if (!r.ok) throw new Error(r.errors[0].message);
    const res = await within(5000, run(r.graph, memIO(), 'r1').done);
    expect(res).toMatchObject({ status: 'error', error: { nodeId: 'W', message: expect.stringMatching(/collected 5,000 values in an indexing output tunnel/) } });
  });
});

import { describe, expect, it } from 'vitest';
import { run } from './test-helpers';

const noErr = { status: false, code: 0, source: '' };
const bad = { status: true, code: 7, source: 'x' };

describe('error nodes', () => {
  it('err.merge picks the first set error, else the first input', () => {
    expect(run('err.merge', { in0: noErr, in1: bad })).toEqual({ value: bad });
    expect(run('err.merge', { in0: noErr, in1: noErr })).toEqual({ value: noErr });
    expect(run('err.merge', { in0: bad, in1: { status: true, code: 9, source: 'y' } })).toEqual({ value: bad });
    expect(run('err.merge', { in2: bad }, { count: 3 })).toEqual({ value: bad });
  });
  it('err.make, clear, text', () => {
    expect(run('err.make', { code: 5, source: 'psu' })).toEqual({ value: { status: true, code: 5, source: 'psu' } });
    expect(run('err.make', { code: 5, status: false }).value.status).toBe(false);
    expect(run('err.clear', { in: bad })).toEqual({ value: noErr });
    expect(run('err.text', { in: bad })).toEqual({ value: 'Error 7 at x' });
    expect(run('err.text', { in: noErr })).toEqual({ value: '' });
  });
});

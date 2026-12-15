import { describe, expect, it } from 'vitest';
import { resolvePorts } from '../registry';
import { run, testRegistry } from './test-helpers';

describe('text nodes', () => {
  it('str.format', () => {
    expect(run('str.format', { in0: 3.14159, in1: 'V' }, { pattern: '%.2f %s' })).toEqual({ value: '3.14 V' });
    expect(run('str.format', { in0: 42.9, in1: 255 }, { pattern: '%d|%x|%%' })).toEqual({ value: '42|ff|%' });
    expect(run('str.format', { in0: 12345.678 }, { pattern: '%.2e' })).toEqual({ value: '1.23e+04' });
    expect(run('str.format', { in0: 0.5 }, { pattern: '%e' })).toEqual({ value: '5.000000e-01' });
  });
  it('str.format inputs are counted from the pattern', () => {
    const def = testRegistry().get('str.format')!;
    const r = resolvePorts(def, { pattern: '%d and %s' }, { in0: { k: 'f64' }, in1: { k: 'string' } });
    expect(r).toMatchObject({ inputs: [{ id: 'in0' }, { id: 'in1' }] });
  });
  it('str.format rejects an unsupported pattern', () => {
    expect(() => run('str.format', {}, { pattern: 'x %q' })).toThrow('Format pattern has %q, which is not supported');
    expect(() => run('str.format', {}, { pattern: '%.2d' })).toThrow('Format pattern has %.2d, which is not supported');
  });
  it('str.parseNumber', () => {
    expect(run('str.parseNumber', { text: '+3.30E+00\n' })).toEqual({ value: 3.3, ok: true });
    expect(run('str.parseNumber', { text: 'V=-12.5 mV' })).toEqual({ value: -12.5, ok: true });
    const r = run('str.parseNumber', { text: 'no digits' });
    expect(r.ok).toBe(false);
    expect(r.value).toBeNaN();
  });
  it('str.concat, length, fromNumber', () => {
    expect(run('str.concat', { in0: 'a', in1: 'b' })).toEqual({ value: 'ab' });
    expect(run('str.concat', { in0: 'a', in2: 'c' }, { count: 3 })).toEqual({ value: 'ac' });
    expect(run('str.length', { text: 'abc' })).toEqual({ value: 3 });
    expect(run('str.fromNumber', { x: 3.3 })).toEqual({ value: '3.3' });
    expect(run('str.fromNumber', { x: 3.3 }, { format: '%.3f' })).toEqual({ value: '3.300' });
  });
  it('split, replace, upper, lower, trim', () => {
    expect(run('str.split', { text: 'a,b,c' })).toEqual({ parts: ['a', 'b', 'c'] });
    expect(run('str.split', { text: 'a;b', sep: ';' })).toEqual({ parts: ['a', 'b'] });
    expect(run('str.replace', { text: 'a-b-c', find: '-', with: '+' })).toEqual({ value: 'a+b+c' });
    expect(run('str.replace', { text: 'abc', find: '' })).toEqual({ value: 'abc' });
    expect(run('str.upper', { text: 'aB' })).toEqual({ value: 'AB' });
    expect(run('str.lower', { text: 'aB' })).toEqual({ value: 'ab' });
    expect(run('str.trim', { text: '  hi\n' })).toEqual({ value: 'hi' });
  });
  it('str.match', () => {
    expect(run('str.match', { text: 'V=3.3 ok' }, { pattern: '\\d+\\.\\d' })).toEqual({ before: 'V=', match: '3.3', after: ' ok', found: true });
    expect(run('str.match', { text: 'abc' }, { pattern: 'z' })).toEqual({ before: 'abc', match: '', after: '', found: false });
    expect(() => run('str.match', { text: 'a' }, { pattern: '(' })).toThrow(/not a valid regular expression/);
  });
});

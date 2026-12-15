import { describe, expect, it } from 'vitest';
import { NodeRegistry, resolvePorts } from '../registry';
import { registerAll } from './index';
import { run } from './test-helpers';

const NUM = { k: 'f64' } as const;
const rec = (...fields: [string, unknown][]) => ({ k: 'record', fields: fields.map(([name, type]) => ({ name, type })) });

describe('json.stringify', () => {
  it('writes compact and pretty JSON', () => {
    expect(run('json.stringify', { value: { a: 1, b: [true, 'x'] } })).toEqual({ text: '{"a":1,"b":[true,"x"]}' });
    expect(run('json.stringify', { value: { a: 1 } }, { pretty: true })).toEqual({ text: '{\n  "a": 1\n}' });
    expect(run('json.stringify', { value: [] }, { pretty: true })).toEqual({ text: '[]' });
    expect(run('json.stringify', { value: 'a"b\n' })).toEqual({ text: '"a\\"b\\n"' });
  });
  it('handles long integers, complex numbers, not-a-number and undefined', () => {
    expect(run('json.stringify', { value: 2n ** 62n })).toEqual({ text: '4611686018427387904' });
    expect(run('json.stringify', { value: { re: 1, im: -2 } })).toEqual({ text: '{"re":1,"im":-2}' });
    expect(run('json.stringify', { value: [NaN, Infinity] })).toEqual({ text: '[null,null]' });
    expect(run('json.stringify', { value: undefined })).toEqual({ text: 'null' });
  });
  it('round-trips through parse', () => {
    const v = { name: 'x', list: [1, 2.5, -3], ok: false };
    const text = run('json.stringify', { value: v }).text;
    expect(JSON.parse(text)).toEqual(v);
  });
});

describe('json.parse', () => {
  it('parses into the configured type', () => {
    const type = rec(['v', NUM], ['tags', { k: 'array', of: { k: 'string' } }]);
    const r = run('json.parse', { text: '{"v": 3.5, "tags": ["a","b"], "extra": 1}' }, { type });
    expect(r.value).toEqual({ v: 3.5, tags: ['a', 'b'] });
    expect(r.errOut).toEqual({ status: false, code: 0, source: '' });
  });
  it('json.parse of {"v":"x"} as record{v:number} sets 5501 with "$.v is text, expected number"', () => {
    const r = run('json.parse', { text: '{"v":"x"}' }, { type: rec(['v', NUM]) });
    expect(r.errOut).toMatchObject({ status: true, code: 5501 });
    expect(r.errOut.source).toContain('$.v is text, expected number');
    expect(r.value).toEqual({ v: 0 });
  });
  it('names the first mismatched path in a list', () => {
    const type = rec(['readings', { k: 'array', of: NUM }]);
    const r = run('json.parse', { text: '{"readings":[1,2,"x",4]}' }, { type });
    expect(r.errOut).toMatchObject({ status: true, code: 5501 });
    expect(r.errOut.source).toContain('$.readings[2] is text, expected number');
  });
  it('reports missing fields, wrong shapes and whole-number rules', () => {
    expect(run('json.parse', { text: '{}' }, { type: rec(['v', NUM]) }).errOut.source).toContain('$.v is missing, expected number');
    expect(run('json.parse', { text: '[1]' }, { type: NUM }).errOut.source).toContain('$ is list, expected number');
    expect(run('json.parse', { text: '5' }, { type: { k: 'array', of: NUM } }).errOut.source).toContain('$ is number, expected list of number');
    expect(run('json.parse', { text: 'null' }, { type: NUM }).errOut.source).toContain('$ is nothing, expected number');
    expect(run('json.parse', { text: 'true' }, { type: NUM }).errOut.source).toContain('$ is true/false, expected number');
    expect(run('json.parse', { text: '1.5' }, { type: { k: 'i32' } }).errOut.source).toContain('$ is 1.5, expected integer');
    expect(run('json.parse', { text: '300' }, { type: { k: 'u8' } }).errOut.source).toContain('$ is 300, expected byte');
    expect(run('json.parse', { text: '{"a":{"b":1}}' }, { type: rec(['a', rec(['b', { k: 'string' }])]) }).errOut.source).toContain('$.a.b is number, expected text');
  });
  it('parses the scalar kinds', () => {
    expect(run('json.parse', { text: '7' }, { type: { k: 'i32' } }).value).toBe(7);
    expect(run('json.parse', { text: '7' }, { type: { k: 'i64' } }).value).toBe(7n);
    expect(run('json.parse', { text: '"hi"' }, { type: { k: 'string' } }).value).toBe('hi');
    expect(run('json.parse', { text: 'true' }, { type: { k: 'bool' } }).value).toBe(true);
    expect(run('json.parse', { text: '{"re":1,"im":2}' }, { type: { k: 'c128' } }).value).toEqual({ re: 1, im: 2 });
    expect(run('json.parse', { text: '"b"' }, { type: { k: 'enum', items: ['a', 'b'] } }).value).toBe(1);
    expect(run('json.parse', { text: '1' }, { type: { k: 'enum', items: ['a', 'b'] } }).value).toBe(1);
    expect(run('json.parse', { text: '"2026-01-02T03:04:05Z"' }, { type: { k: 'time' } }).value).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
    expect(run('json.parse', { text: '1000' }, { type: { k: 'time' } }).value).toBe(1000);
    expect(run('json.parse', { text: '{"status":true,"code":3,"source":"s"}' }, { type: { k: 'error' } }).value).toEqual({ status: true, code: 3, source: 's' });
    expect(run('json.parse', { text: '[[1,2],[3]]' }, { type: { k: 'array', of: { k: 'array', of: NUM } } }).value).toEqual([[1, 2], [3]]);
  });
  it('an invalid document sets 5502', () => {
    const r = run('json.parse', { text: '{"v": ' }, { type: NUM });
    expect(r.errOut).toMatchObject({ status: true, code: 5502 });
    expect(r.errOut.source).toMatch(/Invalid JSON/);
    expect(r.value).toBe(0);
  });
  it('default type is a number, ports follow the configured type', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const def = reg.get('json.parse')!;
    expect(run('json.parse', { text: '2' }).value).toBe(2);
    expect(resolvePorts(def, { type: rec(['v', NUM]) }, { text: { k: 'string' } })).toMatchObject({ outputs: [{ id: 'value', type: rec(['v', NUM]) }, { id: 'errOut', type: { k: 'error' } }] });
  });
});

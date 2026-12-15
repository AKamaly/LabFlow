import { describe, expect, it } from 'vitest';
import { NodeRegistry, parseConfig, resolvePorts } from '../registry';
import { registerAll } from './index';
import { run } from './test-helpers';

describe('math.formula node', () => {
  it("formula 'y = a*sin(x) + b' with a=2,x=pi/2,b=1 gives 3", () => {
    expect(run('math.formula', { a: 2, x: Math.PI / 2, b: 1 }, { text: 'y = a*sin(x) + b' })).toEqual({ y: 3 });
  });
  it("formula rejects 'require(1)' with \"Unknown function require\"", () => {
    expect(() => run('math.formula', {}, { text: 'y = require(1)' })).toThrow('Unknown function require');
    const reg = new NodeRegistry();
    registerAll(reg);
    const r = parseConfig(reg.get('math.formula')!, { text: 'y = require(1)' });
    expect(r).toEqual({ ok: false, error: expect.stringContaining('Unknown function require') });
  });
  it('several assignments give several outputs', () => {
    expect(run('math.formula', { a: 2, x: Math.PI / 2, b: 1 }, { text: 'y = a*sin(x) + b; z = y^2' })).toEqual({ y: 3, z: 9 });
  });
  it('f64 lists broadcast, shorter list sets the length', () => {
    expect(run('math.formula', { x: [1, 2, 3] }, { text: 'y = x * 2' })).toEqual({ y: [2, 4, 6] });
    expect(run('math.formula', { x: [1, 2, 3], k: [10, 20] }, { text: 'y = x + k; z = y > 15' })).toEqual({ y: [11, 22], z: [0, 1] });
    expect(run('math.formula', { x: [[1, 2], [3]] }, { text: 'y = x + 1' })).toEqual({ y: [[2, 3], [4]] });
  });
  it('a formula with no inputs still evaluates', () => {
    expect(run('math.formula', {}, { text: 'y = 2 + 3' })).toEqual({ y: 5 });
  });
  it('integer, bigint and complex-free inputs are read as numbers; complex is refused', () => {
    expect(run('math.formula', { x: 2n ** 40n }, { text: 'y = x' })).toEqual({ y: 2 ** 40 });
    expect(() => run('math.formula', { x: { re: 1, im: 1 } }, { text: 'y = x' })).toThrow(/real number/);
  });
  it('ports come from the text', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const def = reg.get('math.formula')!;
    const f = { k: 'f64' } as const;
    const r = resolvePorts(def, { text: 'y = a*sin(x) + b; z = y^2' }, { a: f, x: f, b: f });
    expect(r).toMatchObject({ inputs: [{ id: 'a' }, { id: 'x' }, { id: 'b' }], outputs: [{ id: 'y', type: f }, { id: 'z', type: f }] });
    const l = resolvePorts(def, { text: 'y = x' }, { x: { k: 'array', of: { k: 'i32' } } });
    expect(l).toMatchObject({ outputs: [{ id: 'y', type: { k: 'array', of: f } }] });
  });
  it('a missing wire is reported by the resolver', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    expect(resolvePorts(reg.get('math.formula')!, { text: 'y = x' }, {})).toEqual({ error: expect.stringContaining('needs a wire') });
  });
  it('has a default that is valid', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    expect(parseConfig(reg.get('math.formula')!, {})).toMatchObject({ ok: true });
  });
  it('the formula source never reaches eval or Function', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['formula/lexer.ts', 'formula/parser.ts', 'formula/eval.ts', 'formula/funcs.ts', 'nodes/formula.ts']) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/\beval\s*\(|new\s+Function|\bFunction\s*\(/);
    }
  });
  it('list inputs and outputs get list port types; number inputs still spread lists', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const def = reg.get('math.formula')!;
    const text = 'for (i = 0; i < len(x); i++) y[i] = k * x[i]';
    const FL = { k: 'array', of: { k: 'f64' } } as const;
    const r = resolvePorts(def, { text }, { x: FL, k: { k: 'f64' } });
    expect(r).toMatchObject({ inputs: [{ id: 'x', type: FL }, { id: 'k', type: { k: 'f64' } }], outputs: [{ id: 'i' }, { id: 'y', type: FL }] });
    expect(run('math.formula', { x: [1, 2], k: 3 }, { text })).toMatchObject({ y: [3, 6] });
    // a list on the number input k runs once per k, each run giving a whole list
    const spread = resolvePorts(def, { text }, { x: FL, k: FL });
    expect(spread).toMatchObject({ outputs: [{ id: 'i', type: FL }, { id: 'y', type: { k: 'array', of: FL } }] });
    expect(run('math.formula', { x: [1, 2], k: [1, 10] }, { text })).toMatchObject({ y: [[1, 2], [10, 20]] });
  });
  it('a parse error in the settings names the line and column', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const r = parseConfig(reg.get('math.formula')!, { text: 'y = 1\nif (y > 0 z = 2' });
    expect(r).toEqual({ ok: false, error: expect.stringContaining('found "z" (line 2, column 11)') });
  });
});

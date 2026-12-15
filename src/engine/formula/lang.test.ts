// The formula language beyond scalar equations: lists, if/else, loops, several statements and outputs.
import { describe, expect, it } from 'vitest';
import { analyze, evaluate, parseFormula, shapes, type Value } from './eval';

const ev = (text: string, vars: Record<string, Value> = {}) => evaluate(parseFormula(text), vars);

describe('formula control flow', () => {
  it('if / else with blocks, on one line or several', () => {
    expect(ev('if (x > 0) y = 1; else y = -1', { x: 3 }).y).toBe(1);
    expect(ev('if (x > 0) y = 1; else y = -1', { x: -3 }).y).toBe(-1);
    expect(ev('if (x > 0) {\n  y = 1\n  z = 2\n} else {\n  y = 3\n  z = 4\n}', { x: 0 })).toEqual({ y: 3, z: 4 });
    expect(ev('if (x < 0) y = -1\nelse if (x == 0) y = 0\nelse y = 1', { x: 0 }).y).toBe(0);
    expect(ev('if (x > 0) { y = 1 } else { y = 2 }', { x: 1 }).y).toBe(1);
  });
  it('an output a branch never set is 0', () => {
    expect(ev('if (x > 0) y = 5', { x: -1 })).toEqual({ y: 0 });
  });
  it('for, while and do while loops with break and continue', () => {
    expect(ev('s = 0; for (i = 1; i <= 10; i++) s += i').s).toBe(55);
    expect(ev('s = 0\nk = 0\nwhile (k < 5) {\n k++\n if (k == 3) continue\n s = s + k\n}').s).toBe(12);
    expect(ev('n = 0; do n = n + 2; while (n < 7)').n).toBe(8);
    expect(ev('f = 1; for (i = 0; ; i++) { if (i >= 4) break; f *= 2 }').f).toBe(16);
  });
  it('logical operators short-circuit and ! negates', () => {
    expect(ev('y = x != 0 && 10 / x > 2', { x: 0 }).y).toBe(0);
    expect(ev('y = x == 0 || bogus', { x: 0 }).y).toBe(1);
    expect(ev('y = !(a > b)', { a: 1, b: 2 }).y).toBe(1);
  });
  it('a loop that never ends stops with an error', () => {
    expect(() => ev('k = 0; while (1) k = k + 1')).toThrow(/ran more than 10000000 times/);
  });
  it('local names are not outputs', () => {
    const p = parseFormula('local i, acc\nacc = 0\nfor (i = 0; i < n; i++) acc += i\ny = acc');
    expect(analyze(p)).toEqual({ inputs: ['n'], outputs: ['y'] });
    expect(evaluate(p, { n: 4 })).toEqual({ y: 6 });
  });
  it('comments', () => {
    expect(ev('// a sum\ny = 1 + 2 // three\n/* z = 5\n more */ w = y * 2')).toEqual({ y: 3, w: 6 });
  });
});

describe('formula lists', () => {
  it('reads elements and makes list outputs', () => {
    const p = parseFormula('n = len(x)\nfor (i = 0; i < n; i++) y[i] = 2 * x[i]');
    expect(shapes(p)).toMatchObject({ x: 1, y: 1 });
    expect(analyze(p)).toEqual({ inputs: ['x'], outputs: ['n', 'i', 'y'] });
    expect(evaluate(p, { x: [1, 2, 3] })).toMatchObject({ n: 3, y: [2, 4, 6] });
  });
  it('2D lists by m[r][c] or m[r, c], zeros, rows and cols', () => {
    const t = 'local r, c\nt = zeros(cols(m), rows(m))\nfor (r = 0; r < rows(m); r++) for (c = 0; c < cols(m); c++) t[c][r] = m[r, c]';
    const p = parseFormula(t);
    expect(shapes(p)).toMatchObject({ m: 2, t: 2 });
    expect(evaluate(p, { m: [[1, 2, 3], [4, 5, 6]] })).toEqual({ t: [[1, 4], [2, 5], [3, 6]] });
  });
  it('list literals, sum, mean, min and max of a list', () => {
    expect(ev('v = [3, 1, 2]; s = sum(v); a = mean(v); lo = min(v); hi = max(v)')).toEqual({ v: [3, 1, 2], s: 6, a: 2, lo: 1, hi: 3 });
    expect(ev('y = max(1, 5, 3)').y).toBe(5);
  });
  it('writing an element never changes the input list', () => {
    const x = [1, 2, 3];
    expect(ev('y = x; y[0] = 9', { x })).toEqual({ y: [9, 2, 3] });
    expect(x).toEqual([1, 2, 3]);
  });
  it('clear errors for out of range, fractional and wrong-kind use', () => {
    expect(() => ev('y = x[3]', { x: [1, 2, 3] })).toThrow('The index 3 is outside x (length 3, so 0 to 2) (line 1, column 7)');
    expect(() => ev('y = x[0.5]', { x: [1, 2] })).toThrow('not a whole number');
    expect(() => ev('y = x + 1', { x: [1, 2] })).toThrow(/x is a list here, but a number is needed/);
    expect(() => ev('y[5] = 1')).toThrow(/outside y \(length 0; writing at 0 adds an element\)/);
  });
});

describe('formula parse errors give line and column', () => {
  const err = (text: string) => {
    try {
      parseFormula(text);
    } catch (e) {
      return (e as Error).message;
    }
    return 'no error';
  };
  it('reports where the problem is', () => {
    expect(err('y = 1\nz = (2 + 3')).toBe('Expected ")", found the end of the formula (line 2, column 11)');
    expect(err('for (i = 0; i < 3) y = i')).toMatch(/Expected ";" after the condition in the for header/);
    expect(err('if x > 0 y = 1')).toMatch(/Expected "\(" after if/);
    expect(err('y = 1\nelse y = 2')).toMatch(/else needs an if before it \(line 2, column 1\)/);
    expect(err('break')).toMatch(/break is only allowed inside a for, while or do loop/);
    expect(err('while = 3')).toMatch(/Expected "\(" after while/);
    expect(err('y = 1 2')).toMatch(/Unexpected "2"; put a ";" or a line break between statements/);
    expect(err('if (1) { y = 1')).toMatch(/Expected "}" to close the block that starts at line 1, column 8/);
    expect(err('y = m[1][2][3]')).toMatch(/at most two indices/);
    expect(err('y = 1 /* open')).toMatch(/never closed/);
    expect(err('y = zeros()')).toMatch(/zeros takes 1 or 2 arguments, got 0/);
  });
});

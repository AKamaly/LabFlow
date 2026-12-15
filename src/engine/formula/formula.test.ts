import { describe, expect, it } from 'vitest';
import { analyze, evaluate, FormulaError, parseFormula } from './eval';
import { tokenize } from './lexer';

const ev = (text: string, vars: Record<string, number> = {}) => evaluate(parseFormula(text), vars);

describe('formula lexer', () => {
  it('reads numbers, names and operators', () => {
    expect(tokenize('y = 1.5e-3*x').map((t) => t.text)).toEqual(['y', '=', '1.5e-3', '*', 'x', '']);
  });
  it('rejects an unknown character with its column', () => {
    expect(() => tokenize('y = a $ b')).toThrow(/Unexpected character "\$"/);
  });
});

describe('formula parser and evaluator', () => {
  it('precedence and associativity', () => {
    expect(ev('y = 2 + 3 * 4').y).toBe(14);
    expect(ev('y = 2 ^ 3 ^ 2').y).toBe(512);
    expect(ev('y = -2 ^ 2').y).toBe(-4);
    expect(ev('y = (2 + 3) * 4 - 10 / 4').y).toBe(17.5);
    expect(ev('y = 7 % 3').y).toBe(1);
    expect(ev('y = -7 % 3').y).toBe(2);
  });
  it('comparisons give 0 or 1', () => {
    expect(ev('y = 3 > 2').y).toBe(1);
    expect(ev('y = 3 <= 2').y).toBe(0);
    expect(ev('y = 2 == 2').y).toBe(1);
    expect(ev('y = 2 != 2').y).toBe(0);
  });
  it('if picks a branch and only evaluates it', () => {
    expect(ev('y = if(x > 0, 10, 20)', { x: 1 }).y).toBe(10);
    expect(ev('y = if(x > 0, 10, 20)', { x: -1 }).y).toBe(20);
    expect(ev('y = if(1, 5, bogus)').y).toBe(5);
  });
  it('several statements with ; or newlines and later ones see earlier ones', () => {
    expect(ev('y = a*sin(x) + b; z = y^2', { a: 2, x: Math.PI / 2, b: 1 })).toEqual({ y: 3, z: 9 });
    expect(ev('p = 2\nq = p * 3\n').q).toBe(6);
  });
  it('constants and functions', () => {
    expect(ev('y = pi').y).toBeCloseTo(Math.PI);
    expect(ev('y = hypot(3, 4)').y).toBe(5);
    expect(ev('y = max(1, 5, 3)').y).toBe(5);
    expect(ev('y = clamp(15, 0, 10)').y).toBe(10);
    expect(ev('y = log10(1000) + ln(e) + log2(8)').y).toBeCloseTo(7);
  });
  it('division by zero follows IEEE', () => {
    expect(ev('y = 1 / 0').y).toBe(Infinity);
    expect(ev('y = 0 / 0').y).toBeNaN();
  });
  it('rejects unknown functions by name', () => {
    expect(() => parseFormula('y = require(1)')).toThrow('Unknown function require');
    expect(() => parseFormula('y = constructor(1)')).toThrow('Unknown function constructor');
    expect(() => parseFormula('y = toString(1)')).toThrow('Unknown function toString');
  });
  it('rejects bad arity, syntax, and assigning a constant', () => {
    expect(() => parseFormula('y = sin(1, 2)')).toThrow('sin takes 1 argument, got 2');
    expect(() => parseFormula('y = if(1, 2)')).toThrow('if takes 3 arguments, got 2');
    expect(() => parseFormula('y = (1 + 2')).toThrow(/Expected "\)"/);
    expect(() => parseFormula('y = 1 +')).toThrow(/Expected a value/);
    expect(() => parseFormula('1 + 2')).toThrow(/assignment/);
    expect(() => parseFormula('pi = 3')).toThrow('pi is a constant and cannot be assigned');
    expect(() => parseFormula('')).toThrow('Formula is empty');
  });
  it('errors carry a position and the type', () => {
    try {
      parseFormula('y = foo(1)');
    } catch (e) {
      expect(e).toBeInstanceOf(FormulaError);
      expect((e as FormulaError).pos).toBe(4);
    }
  });
  it('limits nesting depth', () => {
    expect(() => parseFormula(`y = ${'('.repeat(300)}1${')'.repeat(300)}`)).toThrow(/nested too deeply/);
  });
  it('analyze lists free variables and assigned variables in order', () => {
    expect(analyze(parseFormula('y = a*sin(x) + b; z = y^2'))).toEqual({ inputs: ['a', 'x', 'b'], outputs: ['y', 'z'] });
    expect(analyze(parseFormula('t = 1; y = t + u'))).toEqual({ inputs: ['u'], outputs: ['t', 'y'] });
    expect(analyze(parseFormula('y = y + 1'))).toEqual({ inputs: ['y'], outputs: ['y'] });
  });
  it('a missing variable is reported', () => {
    expect(() => ev('y = q + 1')).toThrow('Variable q has no value');
  });
  it('never touches eval or Function', () => {
    expect(() => parseFormula('y = Function("return 1")()')).toThrow();
    expect(() => parseFormula('y = this.constructor')).toThrow();
  });
});

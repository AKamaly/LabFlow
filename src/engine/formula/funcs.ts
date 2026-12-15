// The scalar functions shared by the formula language and the math nodes.
import { roundHalfEven } from '../nodes/numeric';

/** Floored modulo: the result takes the sign of the divisor. A divisor of 0 gives a. */
export function floorMod(a: number, b: number): number {
  if (b === 0) return a;
  const r = a % b;
  return r !== 0 && (r < 0) !== (b < 0) ? r + b : r;
}

export const clampNum = (x: number, lo: number, hi: number): number => (Number.isNaN(x) ? x : Math.min(Math.max(x, lo), hi));

export interface FormulaFunction { min: number; max: number; fn: (...a: number[]) => number }

const f = (n: number, fn: (...a: number[]) => number): FormulaFunction => ({ min: n, max: n, fn });

/** Own table, looked up through a Map so names like "constructor" are never found. */
export const FUNCTIONS: ReadonlyMap<string, FormulaFunction> = new Map<string, FormulaFunction>([
  ['sin', f(1, Math.sin)], ['cos', f(1, Math.cos)], ['tan', f(1, Math.tan)],
  ['asin', f(1, Math.asin)], ['acos', f(1, Math.acos)], ['atan', f(1, Math.atan)],
  ['atan2', f(2, (y, x) => Math.atan2(y, x))],
  ['sinh', f(1, Math.sinh)], ['cosh', f(1, Math.cosh)], ['tanh', f(1, Math.tanh)],
  ['exp', f(1, Math.exp)], ['ln', f(1, Math.log)], ['log10', f(1, Math.log10)], ['log2', f(1, Math.log2)],
  ['pow10', f(1, (x) => Math.pow(10, x))], ['hypot', f(2, (a, b) => Math.hypot(a, b))],
  ['sqrt', f(1, Math.sqrt)], ['abs', f(1, Math.abs)], ['sign', f(1, Math.sign)],
  ['floor', f(1, Math.floor)], ['ceil', f(1, Math.ceil)], ['round', f(1, roundHalfEven)],
  ['pow', f(2, (a, b) => Math.pow(a, b))], ['mod', f(2, floorMod)], ['clamp', f(3, clampNum)],
  ['min', { min: 1, max: Infinity, fn: (...a) => Math.min(...a) }],
  ['max', { min: 1, max: Infinity, fn: (...a) => Math.max(...a) }],
  ['asinh', f(1, Math.asinh)], ['acosh', f(1, Math.acosh)], ['atanh', f(1, Math.atanh)],
  ['cot', f(1, (x) => 1 / Math.tan(x))], ['sec', f(1, (x) => 1 / Math.cos(x))], ['csc', f(1, (x) => 1 / Math.sin(x))],
  ['trunc', f(1, Math.trunc)], ['rem', f(2, (a, b) => (b === 0 ? a : a % b))], ['cbrt', f(1, Math.cbrt)],
  ['expm1', f(1, Math.expm1)], ['log1p', f(1, Math.log1p)], ['sq', f(1, (x) => x * x)],
  ['deg', f(1, (x) => (x * 180) / Math.PI)], ['rad', f(1, (x) => (x * Math.PI) / 180)],
  ['isnan', f(1, (x) => (Number.isNaN(x) ? 1 : 0))],
]);

/**
 * Functions over lists, by name with their argument counts. len gives the number of elements (rows of a 2D
 * list), rows and cols the size of a 2D list, sum and mean add up a list, zeros(n) and zeros(r, c) make lists
 * of zeros. min and max with one list argument (in FUNCTIONS) give its smallest and largest element.
 */
export const LIST_FUNCTIONS: ReadonlyMap<string, { min: number; max: number; result: 'number' | 'list' }> = new Map([
  ['len', { min: 1, max: 1, result: 'number' }], ['rows', { min: 1, max: 1, result: 'number' }], ['cols', { min: 1, max: 1, result: 'number' }],
  ['sum', { min: 1, max: 1, result: 'number' }], ['mean', { min: 1, max: 1, result: 'number' }],
  ['zeros', { min: 1, max: 2, result: 'list' }],
] as const);

export const CONSTANTS: ReadonlyMap<string, number> = new Map([['pi', Math.PI], ['e', Math.E]]);

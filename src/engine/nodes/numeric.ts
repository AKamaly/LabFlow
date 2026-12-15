// Math nodes. Binary and unary nodes work on numbers and lists of numbers (lists combine by position).
import { z } from 'zod';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { arith } from './num-ops';
import { broadcast } from './util';
import { runRandomSource } from '../random';

const N = { numeric: true } as const;
const F = { k: 'f64' } as const;
const bin = (): PortDef[] => [{ id: 'a', label: 'a', type: N }, { id: 'b', label: 'b', type: N }];
const un = (): PortDef[] => [{ id: 'x', label: 'x', type: N }];

/** True when a pair should stay exact: one side a bigint, both whole. */
const bigPair = (a: unknown, b: unknown): boolean =>
  (typeof a === 'bigint' || typeof b === 'bigint') && [a, b].every((v) => typeof v === 'bigint' || Number.isInteger(v));

function binary(kind: string, title: string, glyph: string, aliases: string[], doc: string, f: (a: number, b: number) => number,
  out: PortDef['type'] = { sameAs: 'a' }, big?: (a: bigint, b: bigint) => bigint): NodeDef {
  return {
    kind, title, category: 'Math', aliases, glyph, inputs: bin(), outputs: [{ id: 'value', label: 'result', type: out }],
    effects: 'pure', doc,
    // Two bigints (i64, u64) stay exact when the node keeps the input type.
    evaluate: (i) => ({ value: broadcast([i.a, i.b], ([a, b]) => (big && bigPair(a, b) ? big(BigInt(a as bigint), BigInt(b as bigint)) : f(Number(a), Number(b)))) }),
  };
}

function arithmetic(kind: string, title: string, glyph: string, aliases: string[], doc: string, op: '+' | '-' | '*'): NodeDef {
  return {
    kind, title, category: 'Math', aliases, glyph, inputs: bin(), outputs: [{ id: 'value', label: 'result', type: { sameAs: 'a' } }],
    effects: 'pure', doc,
    evaluate: (i) => ({ value: broadcast([i.a, i.b], ([a, b]) => arith(op, a, b)) }),
  };
}

function unary(kind: string, title: string, glyph: string, aliases: string[], doc: string, f: (x: number) => number,
  out: PortDef['type'] = { sameAs: 'x' }, big?: (x: bigint) => bigint): NodeDef {
  return {
    kind, title, category: 'Math', aliases, glyph, inputs: un(), outputs: [{ id: 'value', label: 'result', type: out }],
    effects: 'pure', doc,
    evaluate: (i) => ({ value: broadcast([i.x], ([x]) => (big && typeof x === 'bigint' ? big(x) : f(Number(x)))) }),
  };
}

/** Round half to even. */
export function roundHalfEven(x: number): number {
  if (!Number.isFinite(x)) return x;
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

const ROUND = { nearest: roundHalfEven, floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc } as const;

// A generator per run id, for callers without a NodeContext (tests). Nodes use ctx.random.
const prngs = new Map<string, () => number>();
export function runRandom(runId: string): number {
  let g = prngs.get(runId);
  if (!g) {
    if (prngs.size >= 64) prngs.delete(prngs.keys().next().value as string);
    g = runRandomSource(runId);
    prngs.set(runId, g);
  }
  return g();
}

const roundDef: NodeDef<{ mode: keyof typeof ROUND }> = {
  kind: 'num.round', title: 'Round', category: 'Math', aliases: ['round', 'floor', 'ceil', 'truncate'], glyph: 'rnd',
  inputs: un(), outputs: [{ id: 'value', label: 'rounded', type: { sameAs: 'x' } }],
  config: z.object({ mode: z.enum(['nearest', 'floor', 'ceil', 'trunc']).default('nearest') }),
  effects: 'pure',
  doc: 'Rounds a number to a whole number. The mode picks the direction: nearest (halves go to the even neighbour), floor, ceil or trunc (toward zero).',
  evaluate: (i, _c, cfg) => ({ value: broadcast([i.x], ([x]) => (typeof x === 'bigint' ? x : ROUND[cfg.mode](Number(x)))) }),
};

const quotRem: NodeDef = {
  kind: 'num.quotRem', title: 'Quotient and Remainder', category: 'Math', aliases: ['divmod', 'mod', 'remainder', 'modulo'], glyph: 'q/r',
  inputs: [{ id: 'x', label: 'x', type: { k: 'i32' } }, { id: 'y', label: 'y', type: { k: 'i32' } }],
  outputs: [{ id: 'q', label: 'quotient', type: { k: 'i32' } }, { id: 'r', label: 'remainder', type: { k: 'i32' } }],
  effects: 'pure',
  doc: 'Integer division with a floored quotient, so the remainder takes the sign of the divisor. A divisor of 0 gives a quotient of 0 and the remainder x.',
  evaluate: (i) => {
    const x = Number(i.x);
    const y = Number(i.y);
    if (y === 0) return { q: 0, r: x };
    const q = Math.floor(x / y);
    return { q, r: x - q * y };
  },
};

const random: NodeDef = {
  kind: 'num.random', title: 'Random Number', category: 'Math', aliases: ['random', 'rand'], glyph: 'rnd?',
  inputs: [], outputs: [{ id: 'value', label: 'random', type: { k: 'f64' } }],
  effects: 'pure',
  doc: 'Gives a number from 0 up to but not including 1. The numbers come from the run\'s random source, so a run with a fixed seed repeats the same numbers.',
  evaluate: (_i, ctx) => ({ value: ctx.random() }),
};

export function registerNumeric(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [
    arithmetic('num.add', 'Add', '+', ['+', 'add', 'plus', 'sum'], 'Adds two numbers. With a list on one side, every element is added. With two lists, elements pair up by position and the shorter list sets the length. Long integers stay exact, and complex numbers add part by part.', '+'),
    arithmetic('num.sub', 'Subtract', '-', ['-', 'subtract', 'minus'], 'Subtracts b from a, element by element when lists are wired. Long integers stay exact and complex numbers work.', '-'),
    arithmetic('num.mul', 'Multiply', '*', ['*', 'x', 'times', 'multiply'], 'Multiplies two numbers, element by element when lists are wired. Long integers stay exact and complex numbers work.', '*'),
    {
      kind: 'num.div', title: 'Divide', category: 'Math', aliases: ['/', 'divide', 'over'], glyph: '/', inputs: bin(),
      outputs: [{ id: 'value', label: 'result', type: { shapeOf: 'a', el: F, keep: ['i64', 'u64', 'c128', 'c64'] } }], effects: 'pure',
      doc: 'Divides a by b as floating point. A nonzero number over 0 gives plus or minus infinity, and 0 over 0 gives not-a-number. It never raises an error. Two long integers divide as whole numbers (cut toward zero, a zero divisor gives 0), and complex numbers divide as complex numbers.',
      evaluate: (i) => ({ value: broadcast([i.a, i.b], ([a, b]) => arith('/', a, b)) }),
    } satisfies NodeDef,
    quotRem,
    unary('num.inc', 'Increment', '+1', ['inc', 'increment', 'plus one'], 'Adds 1 to a number.', (x) => x + 1, undefined, (x) => x + 1n),
    unary('num.dec', 'Decrement', '-1', ['dec', 'decrement', 'minus one'], 'Subtracts 1 from a number.', (x) => x - 1, undefined, (x) => x - 1n),
    unary('num.neg', 'Negate', '-x', ['negate', 'neg'], 'Flips the sign of a number.', (x) => -x, undefined, (x) => -x),
    unary('num.abs', 'Absolute Value', '|x|', ['abs', 'absolute'], 'Gives the size of a number without its sign.', Math.abs, undefined, (x) => (x < 0n ? -x : x)),
    roundDef,
    unary('num.sqrt', 'Square Root', 'sqrt', ['sqrt', 'root'], 'Gives the square root as a floating point number. A negative input gives not-a-number.', Math.sqrt, { shapeOf: 'x', el: F }),
    binary('num.pow', 'Power', 'x^y', ['pow', 'power', '^', 'exponent'], 'Raises a to the power b, as a floating point number.', Math.pow, { shapeOf: 'a', el: F }),
    binary('num.min', 'Minimum', 'min', ['min', 'smaller', 'lesser'], 'Gives the smaller of two numbers, element by element for lists.', (a, b) => Math.min(a, b), undefined, (a, b) => (a < b ? a : b)),
    binary('num.max', 'Maximum', 'max', ['max', 'larger', 'greater'], 'Gives the larger of two numbers, element by element for lists.', (a, b) => Math.max(a, b), undefined, (a, b) => (a > b ? a : b)),
    random,
  ];
  for (const d of defs) reg.register(d);
}

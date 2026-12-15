// More math: trig, exponentials, misc functions, polynomials, normal noise and complex numbers.
// Functions on real numbers give floats (f64) and broadcast over lists. A complex input is an error.
import type { Complex } from '../../shared/types/datatype';
import { clampNum, floorMod } from '../formula/funcs';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { isComplex } from './num-ops';
import { broadcast } from './util';

const F = { k: 'f64' } as const;
const C = { k: 'c128' } as const;
const N = { numeric: true } as const;

/** A real number from a number or bigint. Anything else (a complex value) is refused. */
export function real(v: unknown, who: string): number {
  if (isComplex(v)) throw new Error(`${who} needs a real number, not a complex one. Use Complex Parts first.`);
  return Number(v);
}

const floatOut = (of: string): PortDef => ({ id: 'value', label: 'result', type: { shapeOf: of, el: F } });

function floatUnary(kind: string, title: string, glyph: string, aliases: string[], doc: string, f: (x: number) => number): NodeDef {
  return {
    kind, title, category: 'Math', aliases, glyph, inputs: [{ id: 'x', label: 'x', type: N }], outputs: [floatOut('x')], effects: 'pure', doc,
    evaluate: (i) => ({ value: broadcast([i.x], ([x]) => f(real(x, title))) }),
  };
}

function floatBinary(kind: string, title: string, glyph: string, aliases: string[], doc: string, ids: [string, string], f: (a: number, b: number) => number): NodeDef {
  return {
    kind, title, category: 'Math', aliases, glyph,
    inputs: [{ id: ids[0], label: ids[0], type: N }, { id: ids[1], label: ids[1], type: N }], outputs: [floatOut(ids[0])], effects: 'pure', doc,
    evaluate: (i) => ({ value: broadcast([i[ids[0]], i[ids[1]]], ([a, b]) => f(real(a, title), real(b, title))) }),
  };
}

const sameUnary = (kind: string, title: string, glyph: string, aliases: string[], doc: string, f: (x: number) => number, big: (x: bigint) => bigint): NodeDef => ({
  kind, title, category: 'Math', aliases, glyph, inputs: [{ id: 'x', label: 'x', type: N }],
  outputs: [{ id: 'value', label: 'result', type: { sameAs: 'x' } }], effects: 'pure', doc,
  evaluate: (i) => ({ value: broadcast([i.x], ([x]) => (typeof x === 'bigint' ? big(x) : f(real(x, title)))) }),
});

const mod: NodeDef = {
  kind: 'math.mod', title: 'Modulo', category: 'Math', aliases: ['mod', 'modulo', 'remainder', '%'], glyph: 'mod',
  inputs: [{ id: 'a', label: 'a', type: N }, { id: 'b', label: 'b', type: N }], outputs: [{ id: 'value', label: 'result', type: { sameAs: 'a' } }],
  effects: 'pure',
  doc: 'Gives the remainder of a divided by b, with the sign of b (floored). A divisor of 0 gives a back. Works on whole numbers and on fractions, and on lists.',
  evaluate: (i) => ({
    value: broadcast([i.a, i.b], ([a, b]) => {
      if (typeof a === 'bigint' && typeof b === 'bigint') {
        if (b === 0n) return a;
        const r = a % b;
        return r !== 0n && (r < 0n) !== (b < 0n) ? r + b : r;
      }
      return floorMod(real(a, 'Modulo'), real(b, 'Modulo'));
    }),
  }),
};

const clamp: NodeDef = {
  kind: 'math.clamp', title: 'Clamp', category: 'Math', aliases: ['clamp', 'limit', 'coerce', 'saturate'], glyph: 'clp',
  inputs: [{ id: 'x', label: 'x', type: N }, { id: 'lo', label: 'low', type: N }, { id: 'hi', label: 'high', type: N }],
  outputs: [{ id: 'value', label: 'result', type: { sameAs: 'x' } }], effects: 'pure',
  doc: 'Holds a number between a low and a high limit. Below the low limit gives the low limit, above the high limit gives the high limit. Not-a-number passes through.',
  evaluate: (i) => ({
    value: broadcast([i.x, i.lo, i.hi], ([x, lo, hi]) => {
      if (typeof x === 'bigint' && typeof lo === 'bigint' && typeof hi === 'bigint') return x < lo ? lo : x > hi ? hi : x;
      return clampNum(real(x, 'Clamp'), real(lo, 'Clamp'), real(hi, 'Clamp'));
    }),
  }),
};

const constant = (kind: string, title: string, glyph: string, aliases: string[], value: number, doc: string): NodeDef => ({
  kind, title, category: 'Math', aliases, glyph, inputs: [], outputs: [{ id: 'value', label: title, type: F }], effects: 'pure', doc,
  evaluate: () => ({ value }),
});

const polyEval: NodeDef = {
  kind: 'math.polyEval', title: 'Polynomial', category: 'Math', aliases: ['polynomial', 'poly', 'polyval', 'horner'], glyph: 'p(x)',
  inputs: [{ id: 'coeffs', label: 'coefficients', type: { k: 'array', of: F } }, { id: 'x', label: 'x', type: N }],
  outputs: [floatOut('x')], effects: 'pure',
  doc: 'Evaluates a polynomial at x. The coefficients list starts with the constant term, so [1, 2, 3] means 1 + 2x + 3x squared. An empty list gives 0. A list of x values gives a list of results.',
  evaluate: (i) => {
    const c = (i.coeffs as unknown[]).map(Number);
    return { value: broadcast([i.x], ([x]) => c.reduceRight((acc, k) => acc * real(x, 'Polynomial') + k, 0)) };
  },
};

const randomNormal: NodeDef = {
  kind: 'math.randomNormal', title: 'Random Normal', category: 'Math', aliases: ['gaussian', 'normal', 'random normal', 'randn'], glyph: 'N(0,1)',
  inputs: [{ id: 'mean', label: 'mean', type: F, optional: true, default: 0 }, { id: 'stdev', label: 'standard deviation', type: F, optional: true, default: 1 }],
  outputs: [{ id: 'value', label: 'random', type: F }], effects: 'pure',
  doc: 'Gives a normally distributed random number with the chosen mean and standard deviation (defaults 0 and 1). It draws from the run\'s random source, like Random Number, so a run with a fixed seed repeats the sequence.',
  evaluate: (i, ctx) => {
    const mean = Number(i.mean ?? 0);
    const sd = Number(i.stdev ?? 1);
    const u1 = 1 - ctx.random();   // in (0, 1], so the log is finite
    const u2 = ctx.random();
    return { value: mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) };
  },
};

const cx = (kind: string, title: string, glyph: string, aliases: string[], doc: string, outs: PortDef[], f: (c: Complex) => Record<string, unknown>): NodeDef => ({
  kind, title, category: 'Math', aliases, glyph, inputs: [{ id: 'c', label: 'complex', type: C }], outputs: outs, effects: 'pure', doc,
  evaluate: (i) => f(i.c as Complex),
});

const cxMake: NodeDef = {
  kind: 'cx.make', title: 'Make Complex', category: 'Math', aliases: ['complex', 'make complex', 'to complex'], glyph: 'a+bi',
  inputs: [{ id: 're', label: 'real', type: F }, { id: 'im', label: 'imaginary', type: F, optional: true, default: 0 }],
  outputs: [{ id: 'value', label: 'complex', type: C }], effects: 'pure',
  doc: 'Builds a complex number from a real part and an imaginary part. The imaginary part defaults to 0.',
  evaluate: (i) => ({ value: { re: Number(i.re), im: Number(i.im ?? 0) } }),
};

export function registerMathExt(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [
    floatUnary('math.sin', 'Sine', 'sin', ['sin', 'sine'], 'Gives the sine of an angle in radians.', Math.sin),
    floatUnary('math.cos', 'Cosine', 'cos', ['cos', 'cosine'], 'Gives the cosine of an angle in radians.', Math.cos),
    floatUnary('math.tan', 'Tangent', 'tan', ['tan', 'tangent'], 'Gives the tangent of an angle in radians.', Math.tan),
    floatUnary('math.asin', 'Inverse Sine', 'asin', ['asin', 'arcsin', 'inverse sine'], 'Gives the angle in radians whose sine is x. An x outside -1 to 1 gives not-a-number.', Math.asin),
    floatUnary('math.acos', 'Inverse Cosine', 'acos', ['acos', 'arccos', 'inverse cosine'], 'Gives the angle in radians whose cosine is x. An x outside -1 to 1 gives not-a-number.', Math.acos),
    floatUnary('math.atan', 'Inverse Tangent', 'atan', ['atan', 'arctan', 'inverse tangent'], 'Gives the angle in radians whose tangent is x, between minus and plus half of pi.', Math.atan),
    floatBinary('math.atan2', 'Inverse Tangent of y over x', 'atan2', ['atan2', 'arctan2', 'angle', 'phase'], 'Gives the angle in radians of the point (x, y), in the range minus pi to pi. It uses both signs to pick the quadrant.', ['y', 'x'], Math.atan2),
    floatUnary('math.sinh', 'Hyperbolic Sine', 'sinh', ['sinh'], 'Gives the hyperbolic sine.', Math.sinh),
    floatUnary('math.cosh', 'Hyperbolic Cosine', 'cosh', ['cosh'], 'Gives the hyperbolic cosine.', Math.cosh),
    floatUnary('math.tanh', 'Hyperbolic Tangent', 'tanh', ['tanh'], 'Gives the hyperbolic tangent.', Math.tanh),
    floatUnary('math.exp', 'Exponential', 'e^x', ['exp', 'exponential', 'e to the x'], 'Gives e raised to the power x.', Math.exp),
    floatUnary('math.ln', 'Natural Log', 'ln', ['ln', 'log', 'natural log', 'logarithm'], 'Gives the natural logarithm. Zero gives minus infinity and a negative number gives not-a-number.', Math.log),
    floatUnary('math.log10', 'Log Base 10', 'log10', ['log10', 'common log', 'decibel'], 'Gives the base 10 logarithm.', Math.log10),
    floatUnary('math.log2', 'Log Base 2', 'log2', ['log2', 'binary log'], 'Gives the base 2 logarithm.', Math.log2),
    floatUnary('math.pow10', 'Ten to the Power', '10^x', ['pow10', 'ten to the', 'antilog'], 'Gives 10 raised to the power x.', (x) => Math.pow(10, x)),
    floatBinary('math.hypot', 'Hypotenuse', 'hyp', ['hypot', 'hypotenuse', 'magnitude', 'pythagoras'], 'Gives the square root of a squared plus b squared without overflowing on large values.', ['a', 'b'], Math.hypot),
    mod,
    sameUnary('math.sign', 'Sign', 'sgn', ['sign', 'signum'], 'Gives -1 for a negative number, 1 for a positive number and 0 for zero.', Math.sign, (x) => (x > 0n ? 1n : x < 0n ? -1n : 0n)),
    clamp,
    sameUnary('math.floor', 'Floor', 'flr', ['floor', 'round down'], 'Rounds down to the nearest whole number.', Math.floor, (x) => x),
    sameUnary('math.ceil', 'Ceiling', 'ceil', ['ceil', 'ceiling', 'round up'], 'Rounds up to the nearest whole number.', Math.ceil, (x) => x),
    constant('math.pi', 'Pi', 'pi', ['pi', '3.14159'], Math.PI, 'The constant pi, the ratio of a circle\'s circumference to its diameter.'),
    constant('math.e', 'Euler Number', 'e', ['e', 'euler', '2.71828'], Math.E, 'The constant e, the base of the natural logarithm.'),
    polyEval,
    randomNormal,
    cxMake,
    cx('cx.parts', 'Complex Parts', 'Re,Im', ['complex parts', 'real part', 'imaginary part', 'split complex'], 'Splits a complex number into its real and imaginary parts.',
      [{ id: 're', label: 'real', type: F }, { id: 'im', label: 'imaginary', type: F }], (c) => ({ re: c.re, im: c.im })),
    cx('cx.abs', 'Complex Magnitude', '|z|', ['complex abs', 'magnitude', 'modulus'], 'Gives the length of a complex number, the square root of re squared plus im squared.',
      [{ id: 'value', label: 'magnitude', type: F }], (c) => ({ value: Math.hypot(c.re, c.im) })),
    cx('cx.arg', 'Complex Angle', 'arg', ['complex arg', 'phase', 'angle', 'argument'], 'Gives the angle of a complex number in radians, from minus pi to pi.',
      [{ id: 'value', label: 'angle', type: F }], (c) => ({ value: Math.atan2(c.im, c.re) })),
    cx('cx.conj', 'Complex Conjugate', 'z*', ['conjugate', 'conj', 'complex conjugate'], 'Flips the sign of the imaginary part.',
      [{ id: 'value', label: 'conjugate', type: C }], (c) => ({ value: { re: c.re, im: -c.im } })),
  ];
  for (const d of defs) reg.register(d);
}

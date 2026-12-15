// Arithmetic over the number kinds a wire can carry: JS numbers, bigints (i64) and complex values.
import type { Complex } from '../../shared/types/datatype';

export const isComplex = (v: unknown): v is Complex =>
  typeof v === 'object' && v !== null && typeof (v as Complex).re === 'number' && typeof (v as Complex).im === 'number';

export const toComplex = (v: unknown): Complex => (isComplex(v) ? v : { re: Number(v), im: 0 });

type Op = '+' | '-' | '*' | '/';

function realOp(op: Op, a: number, b: number): number {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    default: return a / b;
  }
}

function bigOp(op: Op, a: bigint, b: bigint): bigint {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    default: return b === 0n ? 0n : a / b;   // whole-number division truncates; a zero divisor gives 0
  }
}

function complexOp(op: Op, x: Complex, y: Complex): Complex {
  switch (op) {
    case '+': return { re: x.re + y.re, im: x.im + y.im };
    case '-': return { re: x.re - y.re, im: x.im - y.im };
    case '*': return { re: x.re * y.re - x.im * y.im, im: x.re * y.im + x.im * y.re };
    default: {
      const d = y.re * y.re + y.im * y.im;
      return { re: (x.re * y.re + x.im * y.im) / d, im: (x.im * y.re - x.re * y.im) / d };
    }
  }
}

/**
 * One arithmetic step on two scalars. Complex wins over everything. Two bigints stay exact.
 * A bigint with a whole number stays a bigint (so i64 + i32 is exact); with a fractional number it becomes a float.
 */
export function arith(op: Op, a: unknown, b: unknown): number | bigint | Complex {
  if (isComplex(a) || isComplex(b)) return complexOp(op, toComplex(a), toComplex(b));
  if (typeof a === 'bigint' || typeof b === 'bigint') {
    const whole = (v: unknown) => typeof v === 'bigint' || Number.isInteger(v);
    if (whole(a) && whole(b)) return bigOp(op, BigInt(a as bigint | number), BigInt(b as bigint | number));
  }
  return realOp(op, Number(a), Number(b));
}

// Numeric representations: the integer widths, the float kinds and the complex kinds a wire can carry, with
// the conversions between them.
//
// Value shapes: i8, u8, i16, u16, i32 and u32 are JS numbers; i64 and u64 are JS bigints (so no digit is lost);
// f32 (single) is a JS number rounded with Math.fround; f64 and ext are JS numbers. ext (extended) is stored as
// a 64-bit double: the kind exists so programs and files that name it load and run, but it carries no more
// precision than f64. c64 (complex single) and c128 (complex double) are { re, im }; c64 parts are fround.
//
// Conversion rules, as in LabVIEW: a float converted to an integer rounds to the nearest whole number (halves to
// even) and SATURATES at the ends of the range (300.7 to a byte is 255, -5 to a byte is 0). An integer converted
// to a narrower integer WRAPS (keeps the low bits: 300 as a byte is 44). Not-a-number converts to 0.
import type { DataType } from './datatype';

export type IntKind = 'i8' | 'u8' | 'i16' | 'u16' | 'i32' | 'u32' | 'i64' | 'u64';
export type FloatKind = 'f32' | 'f64' | 'ext';
export type ComplexKind = 'c64' | 'c128';

export const INT_SPECS: Record<IntKind, { bits: 8 | 16 | 32 | 64; signed: boolean }> = {
  i8: { bits: 8, signed: true }, u8: { bits: 8, signed: false },
  i16: { bits: 16, signed: true }, u16: { bits: 16, signed: false },
  i32: { bits: 32, signed: true }, u32: { bits: 32, signed: false },
  i64: { bits: 64, signed: true }, u64: { bits: 64, signed: false },
};

export const INT_KINDS = Object.keys(INT_SPECS) as IntKind[];
export const FLOAT_KINDS: readonly FloatKind[] = ['f32', 'f64', 'ext'];
export const COMPLEX_KINDS: readonly ComplexKind[] = ['c64', 'c128'];
/** Every numeric representation, in the order a representation menu lists them. */
export const NUMERIC_REPRESENTATIONS = ['i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64', 'ext', 'c64', 'c128'] as const;
export type NumericKind = (typeof NUMERIC_REPRESENTATIONS)[number];

export const isIntKind = (k: string): k is IntKind => k in INT_SPECS;
export const isFloatKind = (k: string): k is FloatKind => k === 'f32' || k === 'f64' || k === 'ext';
export const isComplexKind = (k: string): k is ComplexKind => k === 'c64' || k === 'c128';
/** True for the kinds whose values are bigints. */
export const isBigKind = (k: string): boolean => k === 'i64' || k === 'u64';

/** The smallest and largest value of an integer kind, as bigints. */
export function intRange(k: IntKind): [bigint, bigint] {
  const { bits, signed } = INT_SPECS[k];
  return signed ? [-(1n << BigInt(bits - 1)), (1n << BigInt(bits - 1)) - 1n] : [0n, (1n << BigInt(bits)) - 1n];
}

/** Round half to even (the default IEEE rounding, and what LabVIEW uses for float to integer). */
export function roundEven(x: number): number {
  if (!Number.isFinite(x)) return x;
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

const fromBig = (k: IntKind, b: bigint): number | bigint => (INT_SPECS[k].bits === 64 ? b : Number(b));

/** An integer value (number or bigint) wrapped to the width of `k`: the low bits are kept. */
export function wrapInt(k: IntKind, v: number | bigint): number | bigint {
  const { bits, signed } = INT_SPECS[k];
  const b = typeof v === 'bigint' ? v : Number.isFinite(v) ? BigInt(Math.trunc(roundEven(v))) : 0n;
  return fromBig(k, signed ? BigInt.asIntN(bits, b) : BigInt.asUintN(bits, b));
}

/** A float rounded half to even and held at the ends of the range of `k`. NaN gives 0. */
export function saturateInt(k: IntKind, v: number | bigint): number | bigint {
  const [lo, hi] = intRange(k);
  if (typeof v === 'bigint') return fromBig(k, v < lo ? lo : v > hi ? hi : v);
  if (Number.isNaN(v)) return fromBig(k, 0n);
  if (v === Infinity) return fromBig(k, hi);
  if (v === -Infinity) return fromBig(k, lo);
  const r = roundEven(v);
  // Compare as numbers first: Number(hi) for 64 bits is 2^63 or 2^64 exactly, so anything at or past it saturates.
  if (r >= Number(hi)) return fromBig(k, hi);
  if (r <= Number(lo)) return fromBig(k, lo);
  return fromBig(k, BigInt(r));
}

/** A single-precision value: the nearest float32, as a JS number. */
export const toSingle = (v: unknown): number => Math.fround(Number(v));

/**
 * Converts one value to numeric kind `to`, the way a conversion node does. `from` says what kind the value
 * had: a float source saturates into an integer kind, an integer source wraps. When `from` is not known,
 * a bigint counts as an integer and a number as an integer when it is whole, else as a float.
 */
export function convertNumber(v: unknown, to: NumericKind, from?: string): unknown {
  const cx = v && typeof v === 'object' && 're' in (v as object) ? (v as { re: number; im: number }) : null;
  if (to === 'c64' || to === 'c128') {
    const re = cx ? cx.re : Number(v);
    const im = cx ? cx.im : 0;
    return to === 'c64' ? { re: Math.fround(re), im: Math.fround(im) } : { re, im };
  }
  if (cx) throw new Error('A complex number does not convert to a real type. Use Complex Parts first.');
  if (to === 'f32') return toSingle(v);
  if (to === 'f64' || to === 'ext') return Number(v);
  if (typeof v === 'boolean') return wrapInt(to, v ? 1 : 0);
  const n = typeof v === 'bigint' ? v : Number(v);
  const floatSource = from !== undefined ? isFloatKind(from) || isComplexKind(from) : typeof n === 'number' && !Number.isInteger(n);
  return floatSource ? saturateInt(to, n) : wrapInt(to, n);
}

/**
 * Makes a value typed by a user (a panel control, a constant) fit its kind: integers round and saturate,
 * singles round to float32, i64 and u64 become bigints. Text is read as a number; i64 and u64 text is read
 * exactly. Gives undefined when the text is not a number.
 */
export function conformNumber(k: NumericKind, v: unknown): unknown {
  if (typeof v === 'string') {
    const t = v.trim();
    if (isBigKind(k) && /^[-+]?\d+$/.test(t)) return saturateInt(k as IntKind, BigInt(t));
    if (t === '') return undefined;
    const n = Number(t);
    if (Number.isNaN(n) && !/^nan$/i.test(t)) return undefined;
    return convertNumber(n, k, 'f64');
  }
  return convertNumber(v, k, typeof v === 'bigint' ? 'i64' : 'f64');
}

/** The numeric kind of a type, or null when it is not a scalar number. */
export function numericKindOf(t: DataType): NumericKind | null {
  return (NUMERIC_REPRESENTATIONS as readonly string[]).includes(t.k) ? (t.k as NumericKind) : null;
}

/**
 * Reads what a user typed for a value of numeric kind `k`. Integer kinds need a whole number inside the range;
 * i64 and u64 are read digit for digit. Singles round to float32. Complex kinds take "re, im", "a+bi" or a
 * plain real number. Throws a plain message when the text does not fit.
 */
export function parseNumericText(k: NumericKind, text: string): unknown {
  const t = text.trim();
  if (k === 'c64' || k === 'c128') {
    const c = parseComplexText(t);
    if (!c) throw new Error(`"${text}" is not a complex number. Write it as 1.5, 2i, 1.5+2i or 1.5, 2.`);
    return convertNumber(c, k);
  }
  if (isIntKind(k)) {
    const [lo, hi] = intRange(k);
    let b: bigint;
    if (/^[-+]?\d+$/.test(t)) b = BigInt(t);
    else {
      const n = Number(t);
      if (t === '' || Number.isNaN(n)) throw new Error(`"${text}" is not a number.`);
      if (!Number.isInteger(n)) throw new Error(`"${text}" is not a whole number.`);
      b = BigInt(n);
    }
    if (b < lo || b > hi) throw new Error(`${t} is outside the range of ${k} (${lo} to ${hi}).`);
    return isBigKind(k) ? b : Number(b);
  }
  const n = Number(t);
  if (t === '' || (Number.isNaN(n) && !/^nan$/i.test(t))) throw new Error(`"${text}" is not a number.`);
  return k === 'f32' ? Math.fround(n) : n;
}

function parseComplexText(t: string): { re: number; im: number } | null {
  if (t.startsWith('{')) {
    try {
      const o = JSON.parse(t) as { re?: unknown; im?: unknown };
      return typeof o.re === 'number' && typeof o.im === 'number' ? { re: o.re, im: o.im } : null;
    } catch {
      return null;
    }
  }
  const pair = /^([^,]+),([^,]+)$/.exec(t);
  if (pair) {
    const re = Number(pair[1].trim());
    const im = Number(pair[2].trim());
    return Number.isNaN(re) || Number.isNaN(im) ? null : { re, im };
  }
  const NUM = '(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
  const m = new RegExp(`^([-+]?${NUM})?\\s*(?:([-+])\\s*(${NUM})?\\s*i)?$`).exec(t);
  if (m && (m[1] !== undefined || m[2] !== undefined)) return { re: m[1] ? Number(m[1]) : 0, im: m[2] ? Number(`${m[2]}${m[3] ?? '1'}`) : 0 };
  const onlyIm = new RegExp(`^([-+]?${NUM})?\\s*i$`).exec(t);
  if (onlyIm) return { re: 0, im: onlyIm[1] === undefined ? 1 : Number(onlyIm[1]) };
  return null;
}

/** Text for one value of a numeric kind: bigints in full, complex as "re + im i". */
export function numericText(v: unknown): string {
  if (typeof v === 'bigint') return v.toString();
  if (v && typeof v === 'object' && 're' in (v as object)) {
    const { re, im } = v as { re: number; im: number };
    return `${re} ${im < 0 || Object.is(im, -0) ? '-' : '+'} ${Math.abs(im)}i`;
  }
  return String(v);
}

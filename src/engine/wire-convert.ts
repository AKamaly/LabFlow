// Run-time conversion for widening wires (I1 of the engine review). The compiler accepts a wire whose type widens
// to the input's type (isAssignable 'coerce': u8 into i32, i32 into i64 or f64, anything into variant, and the same
// inside lists and records). The value is converted on delivery, so a node always receives the type its port says:
// a bigint on an i64 input, a number on an f64 input, a variant on a variant input.
import { isAssignable, typeEquals, type Complex, type DataType } from '../shared/types/datatype';
import { isVariant, makeVariant } from '../shared/types/variant';

export type Convert = (v: unknown) => unknown;

/** The converter that changes nothing. */
export const same: Convert = (v) => v;

function toBigInt(v: unknown): unknown {
  if (typeof v === 'bigint') return v;
  const n = Number(v);
  return Number.isFinite(n) ? BigInt(Math.trunc(n)) : 0n;
}

function toNumber(v: unknown): unknown {
  return typeof v === 'bigint' ? Number(v) : v;
}

function toComplex(v: unknown): unknown {
  if (v && typeof v === 'object' && 're' in v) return v;
  return { re: Number(v), im: 0 } satisfies Complex;
}

function toSingle(v: unknown): unknown {
  return Math.fround(Number(v));
}

function toComplexSingle(v: unknown): unknown {
  const c = (v && typeof v === 'object' && 're' in v ? v : { re: Number(v), im: 0 }) as Complex;
  return { re: Math.fround(c.re), im: Math.fround(c.im) } satisfies Complex;
}

/** The converter for a value of type `from` delivered to an input of type `to` (identity when nothing changes). */
export function converter(from: DataType, to: DataType): Convert {
  if (typeEquals(from, to) || isAssignable(from, to) === false) return same;
  switch (to.k) {
    case 'variant':
      return (v) => (isVariant(v) ? v : makeVariant(from, v));
    case 'i64':
    case 'u64':
      return toBigInt;
    case 'f64':
    case 'ext':
      return toNumber;
    case 'f32':
      return toSingle;
    case 'c128':
      return toComplex;
    case 'c64':
      return toComplexSingle;
    case 'array': {
      if (from.k !== 'array') return same;
      const each = converter(from.of, to.of);
      return each === same ? same : (v) => (Array.isArray(v) ? v.map(each) : v);
    }
    case 'record': {
      if (from.k !== 'record') return same;
      const fields = from.fields.map((f, i) => ({ name: f.name, conv: converter(f.type, to.fields[i].type) }))
        .filter((f) => f.conv !== same);
      if (!fields.length) return same;
      return (v) => {
        if (!v || typeof v !== 'object') return v;
        const out: Record<string, unknown> = { ...(v as Record<string, unknown>) };
        for (const f of fields) out[f.name] = f.conv(out[f.name]);
        return out;
      };
    }
    default:
      return same;   // the smaller integer kinds are JS numbers already
  }
}

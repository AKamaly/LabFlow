// Turns compiled-program data into JSON and back. JSON alone loses bigints (i64), typed arrays (images,
// pending counts), Maps, Sets, undefined in lists, NaN, the infinities and -0, so those become tagged objects.
// Functions cannot be packed: the caller names the node that holds one.
import { PackLibError } from './errors';

const TAG = '$lf';

type Tagged = { [TAG]: string; v?: unknown };

const TYPED: Record<string, new (a: ArrayLike<number>) => ArrayLike<number>> = {
  Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array,
};

export function encodeValue(v: unknown, where = 'a value'): unknown {
  switch (typeof v) {
    case 'undefined':
      return { [TAG]: 'undef' };
    case 'bigint':
      return { [TAG]: 'big', v: v.toString() };
    case 'number':
      if (Number.isNaN(v)) return { [TAG]: 'num', v: 'NaN' };
      if (!Number.isFinite(v)) return { [TAG]: 'num', v: v > 0 ? 'Inf' : '-Inf' };
      if (Object.is(v, -0)) return { [TAG]: 'num', v: '-0' };
      return v;
    case 'string':
    case 'boolean':
      return v;
    case 'function':
    case 'symbol':
      throw new PackLibError(`${where} holds code, which cannot be packed.`);
  }
  if (v === null) return null;
  if (Array.isArray(v)) return v.map((x) => encodeValue(x, where));
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
    const name = v.constructor.name;
    if (!TYPED[name]) throw new PackLibError(`${where} holds a ${name}, which cannot be packed.`);
    return { [TAG]: 'ta', t: name, v: Array.from(v as unknown as ArrayLike<number>, (x) => encodeValue(x, where)) };
  }
  if (v instanceof Map) return { [TAG]: 'map', v: [...v].map(([k, x]) => [encodeValue(k, where), encodeValue(x, where)]) };
  if (v instanceof Set) return { [TAG]: 'set', v: [...v].map((x) => encodeValue(x, where)) };
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) {
    throw new PackLibError(`${where} holds a ${(v as object).constructor?.name ?? 'special'} object, which cannot be packed.`);
  }
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = encodeValue(x, where);
  return TAG in o ? { [TAG]: 'obj', v: o } : o;
}

export function decodeValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decodeValue);
  if (!v || typeof v !== 'object') return v;
  const t = v as Tagged & { t?: string };
  if (typeof t[TAG] === 'string') {
    switch (t[TAG]) {
      case 'undef':
        return undefined;
      case 'big':
        return BigInt(t.v as string);
      case 'num':
        return t.v === 'NaN' ? NaN : t.v === 'Inf' ? Infinity : t.v === '-Inf' ? -Infinity : -0;
      case 'ta': {
        const C = TYPED[t.t ?? ''];
        if (!C) throw new PackLibError('This packed library is damaged (an unknown list kind).');
        return new C((t.v as unknown[]).map(decodeValue) as number[]);
      }
      case 'map':
        return new Map((t.v as [unknown, unknown][]).map(([k, x]) => [decodeValue(k), decodeValue(x)]));
      case 'set':
        return new Set((t.v as unknown[]).map(decodeValue));
      case 'obj':
        return decodePlain(t.v as Record<string, unknown>);
      default:
        throw new PackLibError('This packed library is damaged (an unknown value kind).');
    }
  }
  return decodePlain(v as Record<string, unknown>);
}

function decodePlain(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = decodeValue(x);
  return out;
}

// Flatten To String, Unflatten From String and Type Cast. The byte layout follows the flattened data format
// LabVIEW documents publicly: big-endian by default, numbers as their raw bytes, a string or a list prefixed by
// its length as an i32 (one i32 per dimension for a 2D list), records as their fields in order, true/false as one
// byte, a choice as a u16, a time as 16 bytes (i64 seconds since 1904-01-01 UTC, then a u64 fraction of a second).
//
// The flattened data itself is a byte string: a text value whose characters are the bytes 0 to 255, like text
// read from an instrument. Text inside the data is written as UTF-8 with its length in bytes.
// Extended numbers are held as doubles in LabFlow; they are written as 16-byte IEEE 754 quadruple precision.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import { defaultValue, typeLabel, type Complex, type DataType, type ErrorValue } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry } from '../registry';
import { noErr } from './errflow';

/** Error code for flattened data that does not hold the requested type (too short, a bad length). */
export const FLATTEN_MISMATCH = 5702;
const S = { k: 'string' } as const;
const E = { k: 'error' } as const;
const SECONDS_1904_TO_1970 = 2082844800;

type Endian = 'big' | 'little';

class Writer {
  private parts: Uint8Array[] = [];
  constructor(private readonly little: boolean) {}
  private chunk(n: number, f: (v: DataView) => void): void {
    const b = new Uint8Array(n);
    f(new DataView(b.buffer));
    this.parts.push(b);
  }
  u8(v: number) { this.chunk(1, (d) => d.setUint8(0, v)); }
  i8(v: number) { this.chunk(1, (d) => d.setInt8(0, v)); }
  u16(v: number) { this.chunk(2, (d) => d.setUint16(0, v, this.little)); }
  i16(v: number) { this.chunk(2, (d) => d.setInt16(0, v, this.little)); }
  u32(v: number) { this.chunk(4, (d) => d.setUint32(0, v, this.little)); }
  i32(v: number) { this.chunk(4, (d) => d.setInt32(0, v, this.little)); }
  u64(v: bigint) { this.chunk(8, (d) => d.setBigUint64(0, BigInt.asUintN(64, v), this.little)); }
  i64(v: bigint) { this.chunk(8, (d) => d.setBigInt64(0, BigInt.asIntN(64, v), this.little)); }
  f32(v: number) { this.chunk(4, (d) => d.setFloat32(0, v, this.little)); }
  f64(v: number) { this.chunk(8, (d) => d.setFloat64(0, v, this.little)); }
  bytes(b: Uint8Array) { this.parts.push(b); }
  /** A 16-byte IEEE quadruple from a double (exact: every double is a quad). */
  f128(v: number) {
    const q = doubleToQuad(v);   // big-endian bytes
    this.parts.push(this.little ? q.reverse() : q);
  }
  done(): Uint8Array {
    const n = this.parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(n);
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

class Short extends Error {}

class Reader {
  at = 0;
  private view: DataView;
  constructor(private readonly buf: Uint8Array, private readonly little: boolean) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  private need(n: number, what: string): number {
    if (this.at + n > this.buf.length) throw new Short(`the data ends at byte ${this.buf.length}, but ${what} at byte ${this.at} needs ${n} bytes`);
    const a = this.at;
    this.at += n;
    return a;
  }
  u8() { return this.view.getUint8(this.need(1, 'a byte')); }
  i8() { return this.view.getInt8(this.need(1, 'a byte')); }
  u16() { return this.view.getUint16(this.need(2, 'a 16-bit number'), this.little); }
  i16() { return this.view.getInt16(this.need(2, 'a 16-bit number'), this.little); }
  u32() { return this.view.getUint32(this.need(4, 'a 32-bit number'), this.little); }
  i32() { return this.view.getInt32(this.need(4, 'a 32-bit number'), this.little); }
  u64() { return this.view.getBigUint64(this.need(8, 'a 64-bit number'), this.little); }
  i64() { return this.view.getBigInt64(this.need(8, 'a 64-bit number'), this.little); }
  f32() { return this.view.getFloat32(this.need(4, 'a single'), this.little); }
  f64() { return this.view.getFloat64(this.need(8, 'a double'), this.little); }
  f128() {
    const a = this.need(16, 'an extended number');
    const b = this.buf.slice(a, a + 16);
    return quadToDouble(this.little ? b.reverse() : b);
  }
  bytes(n: number, what: string) {
    const a = this.need(n, what);
    return this.buf.subarray(a, a + n);
  }
  get rest(): Uint8Array {
    return this.buf.subarray(this.at);
  }
}

// ---- IEEE 754 quadruple <-> double ------------------------------------------------------------

/** Big-endian quad bytes for a double: 1 sign bit, 15 exponent bits (bias 16383), 112 fraction bits. */
export function doubleToQuad(v: number): Uint8Array {
  const out = new Uint8Array(16);
  const d = new DataView(new ArrayBuffer(8));
  d.setFloat64(0, v);
  const bits = d.getBigUint64(0);
  const sign = bits >> 63n;
  const exp = Number((bits >> 52n) & 0x7ffn);
  let frac = bits & ((1n << 52n) - 1n);
  let qexp: bigint;
  if (exp === 0x7ff) qexp = 0x7fffn;   // infinity or NaN; the fraction keeps NaN non-zero
  else if (exp === 0 && frac === 0n) qexp = 0n;
  else if (exp === 0) {
    // subnormal double: normalise into the quad's wider exponent range
    let e = -1022;
    while ((frac & (1n << 52n)) === 0n) {
      frac <<= 1n;
      e--;
    }
    frac &= (1n << 52n) - 1n;
    qexp = BigInt(e + 16383);
  } else qexp = BigInt(exp - 1023 + 16383);
  const q = (sign << 127n) | (qexp << 112n) | (frac << 60n);
  for (let i = 0; i < 16; i++) out[i] = Number((q >> BigInt(8 * (15 - i))) & 0xffn);
  return out;
}

/** The double nearest a big-endian quad (rounding the fraction to 52 bits, to nearest, ties to even). */
export function quadToDouble(b: Uint8Array): number {
  let q = 0n;
  for (let i = 0; i < 16; i++) q = (q << 8n) | BigInt(b[i]);
  const sign = q >> 127n ? -1 : 1;
  const qexp = Number((q >> 112n) & 0x7fffn);
  const frac = q & ((1n << 112n) - 1n);
  if (qexp === 0x7fff) return frac === 0n ? sign * Infinity : NaN;
  if (qexp === 0 && frac === 0n) return sign * 0;
  const e = (qexp === 0 ? -16382 : qexp - 16383);
  const mant = (qexp === 0 ? 0n : 1n << 112n) | frac;   // value = mant * 2^(e - 112)
  // Number() of a 113-bit bigint rounds to nearest; scale by powers of two (exact) afterwards.
  let r = Number(mant);
  let shift = e - 112;
  while (shift > 0) { const s = Math.min(shift, 1000); r *= 2 ** s; shift -= s; }
  while (shift < 0) { const s = Math.min(-shift, 1000); r /= 2 ** s; shift += s; }
  return sign * r;
}

// ---- byte strings ----------------------------------------------------------------------------

/** The bytes of a byte string (characters 0 to 255). Other characters are refused. */
export function bytesOfByteString(s: string, who: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 255) throw new Error(`${who}: character ${i} ("${s[i]}") is not a byte. Flattened data and type cast text hold bytes 0 to 255.`);
    out[i] = c;
  }
  return out;
}

export function byteString(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}

// ---- type walk -------------------------------------------------------------------------------

/** Why `t` cannot be flattened, or null when it can. */
export function unflattenable(t: DataType): string | null {
  switch (t.k) {
    case 'array': return unflattenable(t.of);
    case 'record': {
      for (const f of t.fields) {
        const r = unflattenable(f.type);
        if (r) return r;
      }
      return null;
    }
    case 'waveform': case 'variant': case 'image': case 'object': case 'ref': case 'void':
    case 'session': case 'queue': case 'notifier': case 'semaphore': case 'userEvent': case 'job':
      return `${typeLabel(t)} has no flattened form here`;
    default:
      return null;
  }
}

function arrayDims(t: DataType): { depth: number; el: DataType } {
  let depth = 0;
  let cur = t;
  while (cur.k === 'array') {
    depth++;
    cur = cur.of;
  }
  return { depth, el: cur };
}

const utf8 = new TextEncoder();
const utf8Decode = new TextDecoder('utf-8');

function writeValue(w: Writer, t: DataType, v: unknown, prefix: boolean): void {
  switch (t.k) {
    case 'bool': return w.u8(v ? 1 : 0);
    case 'i8': return w.i8(Number(v));
    case 'u8': return w.u8(Number(v));
    case 'i16': return w.i16(Number(v));
    case 'u16': return w.u16(Number(v));
    case 'enum': return w.u16(Number(v));
    case 'i32': return w.i32(Number(v));
    case 'u32': return w.u32(Number(v));
    case 'i64': return w.i64(BigInt(v as bigint | number));
    case 'u64': return w.u64(BigInt(v as bigint | number));
    case 'f32': return w.f32(Number(v));
    case 'f64': return w.f64(Number(v));
    case 'ext': return w.f128(Number(v));
    case 'c64': return (w.f32((v as Complex).re), w.f32((v as Complex).im));
    case 'c128': return (w.f64((v as Complex).re), w.f64((v as Complex).im));
    case 'time': {
      const ms = Number(v);
      const secs = Math.floor(ms / 1000);
      const frac = ms / 1000 - secs;
      w.i64(BigInt(secs + SECONDS_1904_TO_1970));
      w.u64(BigInt(Math.min(2 ** 32 - 1, Math.round(frac * 2 ** 32))) << 32n);
      return;
    }
    case 'string':
    case 'path': {
      const b = utf8.encode(String(v ?? ''));
      if (prefix) w.i32(b.length);
      return w.bytes(b);
    }
    case 'error': {
      const e = v as ErrorValue;
      w.u8(e.status ? 1 : 0);
      w.i32(e.code);
      return writeValue(w, S, e.source, true);
    }
    case 'record':
      for (const f of t.fields) writeValue(w, f.type, (v as Record<string, unknown>)[f.name], true);
      return;
    case 'array': {
      const { depth, el } = arrayDims(t);
      const sizes: number[] = [];
      let cur: unknown = v;
      for (let d = 0; d < depth; d++) {
        const arr = cur as unknown[];
        sizes.push(arr.length);
        cur = arr[0];
      }
      // Every row must match the first so the data is a true N-dimensional block.
      const each = (x: unknown, d: number, fn: (e: unknown) => void): void => {
        const arr = x as unknown[];
        if (arr.length !== sizes[d]) throw new Error(`a ${depth}D list must be rectangular: a row has ${arr.length} values, the first has ${sizes[d]}`);
        for (const e of arr) (d + 1 < depth ? each(e, d + 1, fn) : fn(e));
      };
      if (prefix) for (const n of sizes) w.i32(n);
      if (sizes.some((n) => n === 0)) return;
      each(v, 0, (e) => writeValue(w, el, e, true));
      return;
    }
    default:
      throw new Error(unflattenable(t) ?? `${typeLabel(t)} has no flattened form here`);
  }
}

function readValue(r: Reader, t: DataType, prefix: boolean): unknown {
  switch (t.k) {
    case 'bool': return r.u8() !== 0;
    case 'i8': return r.i8();
    case 'u8': return r.u8();
    case 'i16': return r.i16();
    case 'u16': return r.u16();
    case 'enum': {
      const v = r.u16();
      if (v >= t.items.length) throw new Short(`choice index ${v} is past the last item (${t.items.length - 1})`);
      return v;
    }
    case 'i32': return r.i32();
    case 'u32': return r.u32();
    case 'i64': return r.i64();
    case 'u64': return r.u64();
    case 'f32': return r.f32();
    case 'f64': return r.f64();
    case 'ext': return r.f128();
    case 'c64': return { re: r.f32(), im: r.f32() };
    case 'c128': return { re: r.f64(), im: r.f64() };
    case 'time': {
      const secs = r.i64();
      const frac = r.u64();
      return (Number(secs) - SECONDS_1904_TO_1970) * 1000 + Number(frac >> 32n) / 2 ** 32 * 1000;
    }
    case 'string':
    case 'path': {
      const n = prefix ? r.i32() : r.rest.length;
      if (n < 0) throw new Short(`a text length of ${n} is negative`);
      return utf8Decode.decode(r.bytes(n, `a text of ${n} bytes`));
    }
    case 'error': {
      const status = r.u8() !== 0;
      const code = r.i32();
      return { status, code, source: readValue(r, S, true) as string } satisfies ErrorValue;
    }
    case 'record': {
      const out: Record<string, unknown> = {};
      for (const f of t.fields) out[f.name] = readValue(r, f.type, true);
      return out;
    }
    case 'array': {
      const { depth, el } = arrayDims(t);
      if (!prefix) {
        // No size: as many whole elements as the rest of the data holds (1D only, like a type cast).
        if (depth !== 1) throw new Short('a 2D list needs its sizes; turn on prepend sizes');
        const out: unknown[] = [];
        while (r.rest.length) out.push(readValue(r, el, true));
        return out;
      }
      const sizes: number[] = [];
      for (let d = 0; d < depth; d++) {
        const n = r.i32();
        if (n < 0) throw new Short(`a list size of ${n} is negative`);
        sizes.push(n);
      }
      const total = sizes.reduce((a, b) => a * b, 1);
      // Every element takes at least one byte (text takes four), so a size larger than the data is corrupt.
      if (total * Math.max(1, fixedSize(el)) > r.rest.length) throw new Short(`a list of ${total} elements does not fit in the ${r.rest.length} bytes left`);
      const build = (d: number): unknown[] => Array.from({ length: sizes[d] }, () => (d + 1 < depth ? build(d + 1) : readValue(r, el, true)));
      return total === 0 ? (depth === 1 ? [] : buildEmpty(sizes)) : build(0);
    }
    default:
      throw new Error(unflattenable(t) ?? `${typeLabel(t)} has no flattened form here`);
  }
}

function buildEmpty(sizes: number[]): unknown[] {
  const make = (d: number): unknown[] => (sizes[d] === 0 ? [] : Array.from({ length: sizes[d] }, () => make(d + 1)));
  return make(0);
}

/** Bytes per value of a fixed-size type, or 0 for text, lists and records holding them. */
function fixedSize(t: DataType): number {
  switch (t.k) {
    case 'bool': case 'i8': case 'u8': return 1;
    case 'i16': case 'u16': case 'enum': return 2;
    case 'i32': case 'u32': case 'f32': return 4;
    case 'i64': case 'u64': case 'f64': case 'c64': return 8;
    case 'ext': case 'c128': case 'time': return 16;
    case 'record': {
      let s = 0;
      for (const f of t.fields) {
        const n = fixedSize(f.type);
        if (!n) return 0;
        s += n;
      }
      return s;
    }
    default: return 0;
  }
}

/** Flattens a value of type `t` to bytes. `prefix` adds the size of a top-level string or list. */
export function flattenValue(t: DataType, v: unknown, endian: Endian = 'big', prefix = true): Uint8Array {
  const w = new Writer(endian === 'little');
  writeValue(w, t, v, prefix);
  return w.done();
}

/** Reads a value of type `t` from bytes. Gives the value and the bytes after it. Throws Short-style errors. */
export function unflattenValue(t: DataType, bytes: Uint8Array, endian: Endian = 'big', prefix = true): { value: unknown; rest: Uint8Array } {
  const r = new Reader(bytes, endian === 'little');
  const value = readValue(r, t, prefix);
  return { value, rest: r.rest };
}

// ---- nodes -----------------------------------------------------------------------------------

// The compiler records the wired type under this key (inferConfig). It is not a declared setting, so the
// editor never shows it and a file never holds it.
const IN = '__in';
const inferIn = (port: string) => (config: Record<string, unknown>, inTypes: Record<string, DataType | undefined>) => {
  const t = inTypes[port];
  if (t) {
    const why = unflattenable(t);
    if (why) return { error: why, input: port };
  }
  return { config: { ...config, [IN]: t } };
};

/** The wired type the compiler recorded, or one read from the value (numbers count as f64). */
function wiredType(cfg: Record<string, unknown>, v: unknown): DataType {
  const t = dataTypeSchema.safeParse(cfg[IN]);
  if (t.success) return t.data;
  if (typeof v === 'bigint') return { k: 'i64' };
  if (typeof v === 'boolean') return { k: 'bool' };
  if (typeof v === 'string') return S;
  if (Array.isArray(v)) return { k: 'array', of: typeof v[0] === 'string' ? S : { k: 'f64' } };
  return { k: 'f64' };
}

const ENDIAN = z.enum(['big', 'little']);

type FlatCfg = { prependSizes: boolean; endian: Endian } & Record<string, unknown>;
const flatten: NodeDef<FlatCfg> = {
  kind: 'data.flatten', title: 'Flatten To String', category: 'Text', aliases: ['flatten', 'flatten to string', 'serialize', 'to bytes', 'binary string', 'pack'], glyph: '>01',
  inputs: [{ id: 'value', label: 'value', type: { any: true } }],
  outputs: [{ id: 'data', label: 'flattened data', type: S }],
  config: z.looseObject({ prependSizes: z.boolean().default(true), endian: ENDIAN.default('big') }) as z.ZodType<FlatCfg>,
  inferConfig: inferIn('value'), effects: 'pure',
  doc: 'Turns a value into a byte string in the flattened data layout LabVIEW documents: big-endian by default, numbers as raw bytes, text and lists prefixed with their length as a 32-bit integer (one per dimension for a 2D list), records field by field, true/false as one byte, a choice as a 16-bit number, a time as 16 bytes counted from 1904, an error as status, code and source. Text inside is written as UTF-8. Prepend sizes off leaves out the length of a top-level text or list. Waveforms, variants, images and references have no flattened form here; take their parts out first.',
  evaluate: (i, _c, cfg) => ({ data: byteString(flattenValue(wiredType(cfg, i.value), i.value, cfg.endian, cfg.prependSizes)) }),
};

type UnflatCfg = { type: DataType; prependSizes: boolean; endian: Endian };
const unflatten: NodeDef<UnflatCfg> = {
  kind: 'data.unflatten', title: 'Unflatten From String', category: 'Text', aliases: ['unflatten', 'unflatten from string', 'deserialize', 'from bytes', 'unpack', 'parse binary'], glyph: '01>',
  inputs: [{ id: 'data', label: 'flattened data', type: S }, { id: 'errIn', label: 'error in', type: E, optional: true, default: noErr() }],
  outputs: (c) => [{ id: 'value', label: 'value', type: c.type }, { id: 'rest', label: 'rest of the data', type: S }, { id: 'errOut', label: 'error out', type: E }],
  config: z.object({ type: dataTypeSchema.default({ k: 'f64' }), prependSizes: z.boolean().default(true), endian: ENDIAN.default('big') }).superRefine((c, ctx) => {
    const why = unflattenable(c.type);
    if (why) ctx.addIssue({ code: 'custom', path: ['type'], message: why });
  }),
  effects: 'pure',
  doc: `Reads a value of the type in the type setting from a byte string written by Flatten To String (or by LabVIEW in the same layout), and gives the bytes after it as the rest. Prepend sizes and the byte order must match how the data was written; with prepend sizes off, a top-level list takes as many elements as the data holds. Data too short for the type gives the type's default and error out carries code ${FLATTEN_MISMATCH}. An error on error in passes straight through.`,
  evaluate: (i, _c, cfg) => {
    const e = i.errIn as ErrorValue | undefined;
    if (e?.status) return { value: defaultValue(cfg.type), rest: String(i.data ?? ''), errOut: e };
    try {
      const { value, rest } = unflattenValue(cfg.type, bytesOfByteString(String(i.data ?? ''), 'Unflatten From String'), cfg.endian, cfg.prependSizes);
      return { value, rest: byteString(rest), errOut: noErr() };
    } catch (err) {
      if (!(err instanceof Short) && !(err instanceof Error && /is not a byte/.test(err.message))) throw err;
      return { value: defaultValue(cfg.type), rest: String(i.data ?? ''), errOut: { status: true, code: FLATTEN_MISMATCH, source: `Unflatten From String: ${err.message}` } };
    }
  },
};

/** Types Type Cast handles: number kinds, true/false, text, and 1D lists of numbers. */
function castable(t: DataType): boolean {
  if (t.k === 'string' || t.k === 'bool') return true;
  if (t.k === 'array') return fixedSize(t.of) > 0 && t.of.k !== 'record';
  return fixedSize(t) > 0 && t.k !== 'record' && t.k !== 'time';
}

type CastCfg = { type: DataType } & Record<string, unknown>;
const typeCast: NodeDef<CastCfg> = {
  kind: 'data.typeCast', title: 'Type Cast', category: 'Math', aliases: ['type cast', 'typecast', 'reinterpret', 'bytes to number', 'number to bytes', 'cast'], glyph: 'cast',
  inputs: [{ id: 'x', label: 'x', type: { any: true } }],
  outputs: (c) => [{ id: 'value', label: 'value', type: c.type }],
  config: z.looseObject({ type: dataTypeSchema.default({ k: 'u32' }) }).superRefine((c, ctx) => {
    if (!castable(c.type)) ctx.addIssue({ code: 'custom', path: ['type'], message: `Type Cast gives a number type, true/false, text or a list of numbers, not ${typeLabel(c.type)}` });
  }) as z.ZodType<CastCfg>,
  inferConfig: (config, inTypes) => {
    const t = inTypes.x;
    if (t && !castable(t)) return { error: `Type Cast takes a number, true/false, text or a list of numbers, not ${typeLabel(t)}`, input: 'x' };
    return { config: { ...config, [IN]: t } };
  },
  effects: 'pure',
  doc: 'Reinterprets the bytes of x as another type without converting the value, big-endian as LabVIEW does: the bytes of an f32 1.0 read as a u32 give 1065353216, and a 4-byte text from an instrument read as an i32 gives its number. x and the result can be a number type, true/false, text (a byte string, one character per byte) or a list of numbers; lists and text carry no length here. A list result takes as many whole elements as the bytes hold. A number result needs at least as many bytes as the type; extra bytes are ignored.',
  evaluate: (i, _c, cfg) => {
    const from = wiredType(cfg, i.x);
    const bytes = from.k === 'string' ? bytesOfByteString(String(i.x ?? ''), 'Type Cast') : flattenValue(from, i.x, 'big', false);
    const to = cfg.type;
    if (to.k === 'string') return { value: byteString(bytes) };
    if (to.k === 'array') {
      const size = fixedSize(to.of);
      const whole = bytes.subarray(0, bytes.length - (bytes.length % size));
      return { value: unflattenValue(to, whole, 'big', false).value };
    }
    const size = fixedSize(to);
    if (bytes.length < size) throw new Error(`Type Cast needs ${size} bytes for ${typeLabel(to)}, but x has ${bytes.length}.`);
    return { value: unflattenValue(to, bytes.subarray(0, size), 'big', true).value };
  },
};

export function registerFlatten(reg: NodeRegistry): void {
  for (const d of [flatten, unflatten, typeCast] as NodeDef<any>[]) reg.register(d);
}

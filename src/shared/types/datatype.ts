// LabFlow data types: the type carried by every wire, port and panel item.
//
// Value shapes:
// - enum: the item index (a number).
// - waveform: { t0: number (ms epoch); dt: number (s); y: number[]; attrs?: Record<string, unknown> }.
// - error: { status: boolean; code: number; source: string }.
// - session: a session id string.
// - time: ms since epoch.
// - image: { w; h; channels: 1 | 3 | 4; data } with data row-major, interleaved, 8 bits per channel.
// - i64 and u64: a JS bigint. i8, u8, i16, u16, i32 and u32: a JS number.
// - f32 (single): a JS number rounded to float32. ext (extended): a JS number (stored as a double, see numeric.ts).
// - c128 and c64 (complex single): a complex number { re: number; im: number }.
// - variant: { type: DataType; value: unknown; attrs: Record<string, unknown> } (see variant.ts).
// - queue, notifier, semaphore, userEvent: an opaque reference id string (the object lives in the engine for one run).
// - ref: a typedef (.lftype) reference. Its values have the typedef's type; the compiler resolves it before checking.
// - object: { class: string (absolute .lfclass path, the runtime class); fields: Record<string, unknown> }.
// - job: an async job id string (prog.start); '' is no job.
import { baseName } from '../model/paths';

export type DataType =
  | { k: 'f64' } | { k: 'i32' } | { k: 'u32' } | { k: 'u8' } | { k: 'i16' } | { k: 'u16' } | { k: 'i64' } | { k: 'c128' }
  | { k: 'i8' } | { k: 'u64' } | { k: 'f32' } | { k: 'ext' } | { k: 'c64' }
  | { k: 'bool' } | { k: 'string' } | { k: 'path' } | { k: 'time' }
  | { k: 'array'; of: DataType } | { k: 'record'; fields: { name: string; type: DataType }[] }
  | { k: 'enum'; items: string[] } | { k: 'waveform' } | { k: 'error' } | { k: 'session' } | { k: 'image' } | { k: 'void' }
  | { k: 'variant' } | { k: 'job' }
  | { k: 'queue'; of: DataType } | { k: 'notifier'; of: DataType } | { k: 'semaphore' } | { k: 'userEvent'; of: DataType }
  | { k: 'ref'; path: string }
  | { k: 'object'; class: string };

/** The reference kinds that carry an element type (queue, notifier, user event). */
export const PAYLOAD_REF_KINDS = ['queue', 'notifier', 'userEvent'] as const;

/** The type name a typedef reference shows: the file name without its folder or `.lftype`. */
export function typeRefName(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.lftype$/i, '') || 'type';
}

export type WireClass = 'number' | 'bool' | 'string' | 'record' | 'error' | 'session' | 'other';

/** A waveform. `attrs` holds named attributes (each value a variant or a plain value); it is optional. */
export interface Waveform { t0: number; dt: number; y: number[]; attrs?: Record<string, unknown> }
export interface ImageValue { w: number; h: number; channels: 1 | 3 | 4; data: Uint8Array }
export interface Complex { re: number; im: number }
export interface ErrorValue { status: boolean; code: number; source: string }
/** An object of a class. `class` is the runtime class; `fields` holds every field up the parent chain. */
export interface ObjectValue { class: string; fields: Record<string, unknown> }
/** A value carried with its own type, plus named attributes (a lookup table). */
export interface Variant { type: DataType; value: unknown; attrs: Record<string, unknown> }

const NUMERIC_KINDS = new Set(['f64', 'i32', 'u32', 'u8', 'i16', 'u16', 'i64', 'c128', 'i8', 'u64', 'f32', 'ext', 'c64']);

export function isNumericScalar(t: DataType): boolean {
  return NUMERIC_KINDS.has(t.k);
}

// What each number kind widens to without loss of range. Two of them can lose low digits (as in LabVIEW, where
// the coercion is drawn with a dot): i64 and u64 into f64 or ext above 2^53, and i32, u32, i64 or u64 into f32
// above 2^24. ext is held as a double, so f64 and ext convert both ways without loss.
const WIDENS_TO: Record<string, readonly string[]> = {
  i8: ['i16', 'i32', 'i64', 'f32', 'f64', 'ext', 'c64', 'c128'],
  u8: ['u16', 'i16', 'u32', 'i32', 'i64', 'u64', 'f32', 'f64', 'ext', 'c64', 'c128'],
  u16: ['u32', 'i32', 'i64', 'u64', 'f32', 'f64', 'ext', 'c64', 'c128'],
  u32: ['i64', 'u64', 'f32', 'f64', 'ext', 'c64', 'c128'],
  i16: ['i32', 'i64', 'f32', 'f64', 'ext', 'c64', 'c128'],
  i32: ['i64', 'f32', 'f64', 'ext', 'c64', 'c128'],
  i64: ['f32', 'f64', 'ext', 'c64', 'c128'],
  u64: ['f32', 'f64', 'ext', 'c64', 'c128'],
  f32: ['f64', 'ext', 'c64', 'c128'],
  f64: ['ext', 'c128'],
  ext: ['f64', 'c128'],
  c64: ['c128'],
  c128: [],
};
// Pairs a join never picks because the second loses digits of the first (i32 with f32 joins to f64, not f32).
const LOSSY_JOIN = new Set(['i32>f32', 'u32>f32', 'i64>f32', 'u64>f32', 'i32>c64', 'u32>c64', 'i64>c64', 'u64>c64']);
// Candidates for a join, smallest first.
const JOIN_ORDER = ['i8', 'u8', 'u16', 'i16', 'u32', 'i32', 'u64', 'i64', 'f32', 'f64', 'ext', 'c64', 'c128'] as const;

/** The smallest number type both inputs widen to (u32 with i32 gives i64, u64 with i64 gives f64). */
export function numericJoin(a: DataType, b: DataType): DataType {
  if (a.k === b.k) return a;
  // ext is a double here: joined with f64 it stays ext, as in LabVIEW.
  if ((a.k === 'ext' && b.k === 'f64') || (a.k === 'f64' && b.k === 'ext')) return { k: 'ext' };
  for (const k of JOIN_ORDER) {
    const ok = (t: DataType) => t.k === k || (WIDENS_TO[t.k]?.includes(k) && !LOSSY_JOIN.has(`${t.k}>${k}`));
    if (ok(a) && ok(b)) return { k } as DataType;
  }
  return { k: 'f64' };
}

// ---- Classes ---------------------------------------------------------------
// The class hierarchy is known only from the .lfclass files, so whoever reads a class file registers it here
// (the compiler's class support, the engine server for the docs of a run, the editor). isAssignable and
// defaultValue read it. Keyed by the absolute .lfclass path.

export interface ClassInfo { name: string; parent: string | null; fields: { name: string; type: DataType }[] }
const classInfos = new Map<string, ClassInfo>();

/** Records (or refreshes) what a class file says: its name, its parent and its own fields. */
export function registerClassInfo(path: string, info: ClassInfo): void {
  classInfos.set(path, info);
}

export function classInfo(path: string): ClassInfo | undefined {
  return classInfos.get(path);
}

/** True when `cls` is `ancestor` or inherits from it (as far as the registered classes say). */
export function isSubclassOf(cls: string, ancestor: string): boolean {
  const seen = new Set<string>();
  for (let c: string | null = cls; c && !seen.has(c); c = classInfos.get(c)?.parent ?? null) {
    if (c === ancestor) return true;
    seen.add(c);
  }
  return false;
}

/** The class name shown to users: the file name without .lfclass, or the registered name. */
export function className(path: string): string {
  return classInfos.get(path)?.name ?? (baseName(path) || path).replace(/\.lfclass$/i, '');
}

/** A fresh object of `cls` with every field (own and inherited) at its type default. */
export function defaultObject(cls: string): ObjectValue {
  const chain: ClassInfo[] = [];
  const seen = new Set<string>();
  for (let c: string | null = cls; c && !seen.has(c); c = classInfos.get(c)?.parent ?? null) {
    seen.add(c);
    const info = classInfos.get(c);
    if (info) chain.unshift(info);
  }
  const fields: Record<string, unknown> = {};
  for (const info of chain) for (const f of info.fields) fields[f.name] = defaultValue(f.type);
  return { class: cls, fields };
}

export function typeEquals(a: DataType, b: DataType): boolean {
  if (a.k !== b.k) return false;
  switch (a.k) {
    case 'object':
      return a.class === (b as typeof a).class;
    case 'array':
    case 'queue':
    case 'notifier':
    case 'userEvent':
      return typeEquals(a.of, (b as typeof a).of);
    case 'ref':
      return a.path === (b as typeof a).path;
    case 'record': {
      const bf = (b as typeof a).fields;
      return a.fields.length === bf.length && a.fields.every((f, i) => f.name === bf[i].name && typeEquals(f.type, bf[i].type));
    }
    case 'enum': {
      const bi = (b as typeof a).items;
      return a.items.length === bi.length && a.items.every((x, i) => x === bi[i]);
    }
    default:
      return true;
  }
}

/** 'exact' when the types match, 'coerce' when the value widens safely, false otherwise. */
export function isAssignable(from: DataType, to: DataType): 'exact' | 'coerce' | false {
  if (typeEquals(from, to)) return 'exact';
  if (to.k === 'variant') return from.k === 'void' ? false : 'coerce';
  if (from.k === 'object' || to.k === 'object') {
    // A child class object flows into a parent-typed input unchanged.
    return from.k === 'object' && to.k === 'object' && isSubclassOf(from.class, to.class) ? 'exact' : false;
  }
  if (WIDENS_TO[from.k]?.includes(to.k)) return 'coerce';
  if (from.k === 'array' && to.k === 'array') return isAssignable(from.of, to.of);
  if (from.k === 'record' && to.k === 'record') {
    if (from.fields.length !== to.fields.length) return false;
    let result: 'exact' | 'coerce' = 'exact';
    for (let i = 0; i < from.fields.length; i++) {
      if (from.fields[i].name !== to.fields[i].name) return false;
      const r = isAssignable(from.fields[i].type, to.fields[i].type);
      if (r === false) return false;
      if (r === 'coerce') result = 'coerce';
    }
    return result;
  }
  return false;
}

export function defaultValue(t: DataType): unknown {
  switch (t.k) {
    case 'f64':
    case 'i32':
    case 'u32':
    case 'u8':
    case 'i16':
    case 'u16':
    case 'i8':
    case 'f32':
    case 'ext':
    case 'time':
    case 'enum':
      return 0;
    case 'i64':
    case 'u64':
      return 0n;
    case 'c128':
    case 'c64':
      return { re: 0, im: 0 } satisfies Complex;
    case 'bool':
      return false;
    case 'string':
    case 'path':
    case 'session':
    case 'queue':
    case 'notifier':
    case 'semaphore':
    case 'userEvent':
    case 'job':
      return '';
    case 'array':
      return [];
    case 'record': {
      const out: Record<string, unknown> = {};
      for (const f of t.fields) out[f.name] = defaultValue(f.type);
      return out;
    }
    case 'waveform':
      return { t0: 0, dt: 1, y: [] } satisfies Waveform;
    case 'error':
      return { status: false, code: 0, source: '' } satisfies ErrorValue;
    case 'image':
      return { w: 0, h: 0, channels: 1, data: new Uint8Array(0) } satisfies ImageValue;
    case 'void':
    case 'ref':   // unresolved: resolve the typedef first (shared/model/typedef.ts)
      return undefined;
    case 'variant':
      return { type: { k: 'void' }, value: undefined, attrs: {} } satisfies Variant;
    case 'object':
      return defaultObject(t.class);
  }
}

/** Converts a value of type `from` to type `to`. Throws when the types are not assignable. */
export function coerce(value: unknown, from: DataType, to: DataType): unknown {
  const a = isAssignable(from, to);
  if (a === false) throw new Error(`Cannot convert ${typeLabel(from)} to ${typeLabel(to)}.`);
  if (a === 'exact') return value;
  if (to.k === 'variant') return { type: from, value, attrs: {} } satisfies Variant;
  if (to.k === 'f64' || to.k === 'ext') return Number(value);
  if (to.k === 'f32') return Math.fround(Number(value));
  if (to.k === 'i64' || to.k === 'u64') return BigInt(value as number | bigint);
  if (to.k === 'c128' || to.k === 'c64') {
    const c = value && typeof value === 'object' && 're' in value ? (value as Complex) : { re: Number(value), im: 0 };
    return to.k === 'c64' ? { re: Math.fround(c.re), im: Math.fround(c.im) } : { re: c.re, im: c.im };
  }
  if (from.k === 'array' && to.k === 'array') {
    return (value as unknown[]).map((v) => coerce(v, from.of, to.of));
  }
  if (from.k === 'record' && to.k === 'record') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    from.fields.forEach((f, i) => {
      out[f.name] = coerce(src[f.name], f.type, to.fields[i].type);
    });
    return out;
  }
  return value;
}

export function typeLabel(t: DataType): string {
  switch (t.k) {
    case 'f64':
      return 'number';
    case 'i32':
      return 'integer';
    case 'u32':
      return 'unsigned integer';
    case 'u8':
      return 'byte';
    case 'i16':
      return 'small integer';
    case 'u16':
      return 'unsigned small integer';
    case 'i64':
      return 'long integer';
    case 'c128':
      return 'complex number';
    case 'i8':
      return 'signed byte';
    case 'u64':
      return 'unsigned long integer';
    case 'f32':
      return 'single-precision number';
    case 'ext':
      return 'extended-precision number';
    case 'c64':
      return 'single-precision complex number';
    case 'bool':
      return 'true/false';
    case 'string':
      return 'text';
    case 'path':
      return 'path';
    case 'time':
      return 'time';
    case 'array':
      return `list of ${typeLabel(t.of)}`;
    case 'record':
      return `record {${t.fields.map((f) => f.name).join(', ')}}`;
    case 'enum':
      return 'choice';
    case 'waveform':
      return 'waveform';
    case 'error':
      return 'error';
    case 'session':
      return 'instrument session';
    case 'image':
      return 'image';
    case 'void':
      return 'nothing';
    case 'variant':
      return 'variant';
    case 'queue':
      return `queue of ${typeLabel(t.of)}`;
    case 'notifier':
      return `notifier of ${typeLabel(t.of)}`;
    case 'semaphore':
      return 'semaphore';
    case 'userEvent':
      return `user event of ${typeLabel(t.of)}`;
    case 'ref':
      return typeRefName(t.path);
    case 'object':
      return t.class ? `${className(t.class)} object` : 'object';   // class '' is "any class" (catalog display only)
    case 'job':
      return 'async job';
  }
}

/** The wire colour family. Lists take their element's class. */
export function wireClass(t: DataType): WireClass {
  switch (t.k) {
    case 'array':
      return wireClass(t.of);
    case 'f64':
    case 'i32':
    case 'u32':
    case 'u8':
    case 'i16':
    case 'u16':
    case 'i64':
    case 'c128':
    case 'i8':
    case 'u64':
    case 'f32':
    case 'ext':
    case 'c64':
    case 'enum':
      return 'number';
    case 'bool':
      return 'bool';
    case 'string':
      return 'string';
    case 'record':
      return 'record';
    case 'error':
      return 'error';
    case 'session':
    case 'queue':
    case 'notifier':
    case 'semaphore':
    case 'userEvent':
    case 'job':   // a reference, drawn like a session
      return 'session';
    default:
      return 'other';
  }
}

export function arrayDepth(t: DataType): number {
  let d = 0;
  let cur = t;
  while (cur.k === 'array') {
    d++;
    cur = cur.of;
  }
  return d;
}

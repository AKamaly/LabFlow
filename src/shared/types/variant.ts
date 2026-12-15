// Variant values: a value carried with its own type, plus named attributes.
//
// Attributes are often used as a lookup table with thousands of keys, so each variant made by the
// variant nodes keeps a persistent AttrTable behind its `attrs` field. Setting an attribute gives a new
// table in O(1) and leaves the old one unchanged, so a variant wired to two places never changes under
// either reader. `attrs` is a getter that builds a plain object on first read.
//
// A VariantValue is a class instance (an own getter per object costs about 0.3 us, which a 10,000-key
// table cannot afford). JSON sees { type, value, attrs } through toJSON. structuredClone (postMessage)
// copies only own fields, so anything that sends values across a process boundary must pass them
// through toPlainValue first, or attributes are dropped.
import { isSubclassOf, type DataType, type Variant } from './datatype';

const GONE: unique symbol = Symbol('gone');
type Slot = unknown | typeof GONE;
interface Diff { key: string; value: Slot; next: AttrTable }

/**
 * A persistent string-keyed table. The newest version owns a shared Map; each older version holds the one
 * change that turns its newer neighbour back into itself. Reading an older version moves the Map to it
 * first (re-rooting), so a straight chain of edits costs O(1) per edit and per lookup.
 */
export class AttrTable {
  private data: Map<string, unknown> | Diff;

  private constructor(data: Map<string, unknown>) {
    this.data = data;
  }

  static empty(): AttrTable {
    return new AttrTable(new Map());
  }

  static from(obj: Record<string, unknown>): AttrTable {
    return new AttrTable(new Map(Object.entries(obj ?? {})));
  }

  /** Moves the shared Map to this version and returns it. Iterative, so long chains do not overflow. */
  private reroot(): Map<string, unknown> {
    if (this.data instanceof Map) return this.data;
    const path: AttrTable[] = [];
    let t: AttrTable = this;
    while (!(t.data instanceof Map)) {
      path.push(t);
      t = (t.data as Diff).next;
    }
    const map = t.data;
    for (let i = path.length - 1; i >= 0; i--) {
      const cur = path[i];
      const d = cur.data as Diff;
      const old: Slot = map.has(d.key) ? map.get(d.key) : GONE;
      if (d.value === GONE) map.delete(d.key);
      else map.set(d.key, d.value);
      d.next.data = { key: d.key, value: old, next: cur };
      cur.data = map;
    }
    return map;
  }

  private change(key: string, value: Slot): AttrTable {
    const map = this.reroot();
    const old: Slot = map.has(key) ? map.get(key) : GONE;
    if (value === GONE) map.delete(key);
    else map.set(key, value);
    const next = new AttrTable(map);
    this.data = { key, value: old, next };
    return next;
  }

  get size(): number {
    return this.reroot().size;
  }

  has(key: string): boolean {
    return this.reroot().has(key);
  }

  get(key: string): unknown {
    return this.reroot().get(key);
  }

  set(key: string, value: unknown): AttrTable {
    return this.change(key, value);
  }

  delete(key: string): AttrTable {
    return this.has(key) ? this.change(key, GONE) : this;
  }

  /** Names in code point order. */
  keys(): string[] {
    return [...this.reroot().keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  toObject(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of this.reroot()) {
      if (k === '__proto__') Object.defineProperty(out, k, { value: v, enumerable: true, writable: true, configurable: true });
      else out[k] = v;
    }
    return out;
  }
}

/** A variant made by the variant nodes. Its attributes live in a persistent AttrTable. */
export class VariantValue implements Variant {
  readonly type: DataType;
  readonly value: unknown;
  readonly #table: AttrTable;
  #attrs: Record<string, unknown> | undefined;

  constructor(type: DataType, value: unknown, table: AttrTable) {
    this.type = type;
    this.value = value;
    this.#table = table;
  }

  get attrs(): Record<string, unknown> {
    return (this.#attrs ??= this.#table.toObject());
  }

  get table(): AttrTable {
    return this.#table;
  }

  toJSON(): Variant {
    return { type: this.type, value: this.value, attrs: this.attrs };
  }
}

/** Builds a variant whose attrs come from `table`. */
export function makeVariant(type: DataType, value: unknown, table: AttrTable = AttrTable.empty()): VariantValue {
  return new VariantValue(type, value, table);
}

/** A variant is { type, value, attrs }. attrs may be missing on one that lost it crossing a process boundary. */
export function isVariant(v: unknown): v is Variant {
  if (v instanceof VariantValue) return true;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const t = o.type as { k?: unknown } | null | undefined;
  return 'value' in o && !!t && typeof t === 'object' && typeof t.k === 'string' && (o.attrs === undefined || isPlainObject(o.attrs));
}

const plainTables = new WeakMap<object, AttrTable>();

/** The attribute table of any variant, including plain ones that came from a file or over IPC. */
export function attrTable(v: Variant): AttrTable {
  if (v instanceof VariantValue) return v.table;
  let t = plainTables.get(v);
  if (!t) {
    t = AttrTable.from(v.attrs ?? {});
    plainTables.set(v, t);
  }
  return t;
}

/** Deep copy with every VariantValue turned into plain { type, value, attrs }, ready for postMessage. */
export function toPlainValue(v: unknown): unknown {
  if (v instanceof VariantValue) return { type: v.type, value: toPlainValue(v.value), attrs: toPlainValue(v.attrs) };
  if (Array.isArray(v)) return v.some(needsPlain) ? v.map(toPlainValue) : v;
  if (isPlainObject(v) && needsPlain(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '__proto__') Object.defineProperty(out, k, { value: toPlainValue(x), enumerable: true, writable: true, configurable: true });
      else out[k] = toPlainValue(x);
    }
    return out;
  }
  return v;
}

function needsPlain(v: unknown): boolean {
  if (v instanceof VariantValue) return true;
  if (Array.isArray(v)) return v.some(needsPlain);
  if (isPlainObject(v)) return Object.values(v).some(needsPlain);
  return false;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The type a value's shape implies. Numbers are f64; plain objects become records in key order. */
export function inferType(v: unknown): DataType {
  if (typeof v === 'number') return { k: 'f64' };
  if (typeof v === 'boolean') return { k: 'bool' };
  if (typeof v === 'string') return { k: 'string' };
  if (Array.isArray(v)) return { k: 'array', of: v.length ? inferType(v[0]) : { k: 'f64' } };
  if (isVariant(v)) return { k: 'variant' };
  if (isPlainObject(v)) {
    if (typeof v.status === 'boolean' && typeof v.code === 'number' && typeof v.source === 'string' && Object.keys(v).length === 3) return { k: 'error' };
    if (typeof v.t0 === 'number' && typeof v.dt === 'number' && Array.isArray(v.y)
      && (Object.keys(v).length === 3 || (Object.keys(v).length === 4 && isPlainObject(v.attrs)))) return { k: 'waveform' };
    return { k: 'record', fields: Object.entries(v).map(([name, x]) => ({ name, type: inferType(x) })) };
  }
  return { k: 'void' };
}

/** True when the value has the shape of the type (checked all the way down). */
export function valueMatches(v: unknown, t: DataType): boolean {
  switch (t.k) {
    case 'f64':
    case 'time':
      return typeof v === 'number';
    case 'i32':
      return Number.isInteger(v) && (v as number) >= -2147483648 && (v as number) <= 2147483647;
    case 'u32':
      return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 4294967295;
    case 'enum':
      return Number.isInteger(v) && (v as number) >= 0 && (v as number) < t.items.length;
    case 'u8':
      return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 255;
    case 'i16':
      return Number.isInteger(v) && (v as number) >= -32768 && (v as number) <= 32767;
    case 'u16':
      return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 65535;
    case 'i64':
      return typeof v === 'bigint' && v === BigInt.asIntN(64, v);
    case 'u64':
      return typeof v === 'bigint' && v === BigInt.asUintN(64, v);
    case 'i8':
      return Number.isInteger(v) && (v as number) >= -128 && (v as number) <= 127;
    case 'f32':
      return typeof v === 'number' && (Number.isNaN(v) || Math.fround(v) === v);
    case 'ext':
      return typeof v === 'number';
    case 'c128':
    case 'c64':
      return isPlainObject(v) && typeof v.re === 'number' && typeof v.im === 'number';
    case 'image':
      return isPlainObject(v) && typeof v.w === 'number' && typeof v.h === 'number' && v.data instanceof Uint8Array;
    case 'queue':
    case 'notifier':
    case 'semaphore':
    case 'userEvent':
      return typeof v === 'string';
    case 'ref':
      return true;
    case 'bool':
      return typeof v === 'boolean';
    case 'string':
    case 'path':
    case 'session':
    case 'job':
      return typeof v === 'string';
    case 'array':
      return Array.isArray(v) && v.every((x) => valueMatches(x, t.of));
    case 'record':
      return isPlainObject(v) && t.fields.every((f) => f.name in v && valueMatches(v[f.name], f.type));
    case 'waveform':
      return isPlainObject(v) && typeof v.t0 === 'number' && typeof v.dt === 'number' && Array.isArray(v.y);
    case 'error':
      return isPlainObject(v) && typeof v.status === 'boolean' && typeof v.code === 'number' && typeof v.source === 'string';
    case 'void':
      return v === undefined;
    case 'variant':
      return isVariant(v);
    case 'object':
      // An object of the class or of any child class.
      return isPlainObject(v) && typeof v.class === 'string' && isSubclassOf(v.class, t.class) && isPlainObject(v.fields);
  }
}

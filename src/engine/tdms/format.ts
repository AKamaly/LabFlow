// TDMS files, written and read from the public description of the TDMS file format (segments made of a lead-in,
// metadata and raw data). Clean room: this file is built from the published format description only.
//
// A file is a run of segments. Each segment:
// - Lead-in, 28 bytes: the tag "TDSm", the table of contents mask (u32, always little-endian), then in the segment's
//   byte order the version (u32), the length of the rest of the segment (u64) and the offset of its raw data from
//   the end of the lead-in (u64).
// - Metadata (when the mask says so): the number of objects, then per object its path, its raw data index and its
//   properties.
// - Raw data (when the mask says so): one or more chunks; each chunk holds the values of every object that has
//   raw data in this segment, in object order, either one block per object or interleaved value by value.
//
// Object paths: "/" is the file, "/'group'" a group, "/'group'/'channel'" a channel. A quote in a name is doubled.
// LabFlow writes little-endian segments, one per write, each with a new object list and a single chunk.
// It reads both byte orders, incremental metadata, raw data index reuse, several chunks and interleaved data.

export const TDMS_TAG = 'TDSm';
export const TDMS_VERSION = 4713;
export const TOC = { metaData: 1 << 1, newObjList: 1 << 2, rawData: 1 << 3, interleaved: 1 << 5, bigEndian: 1 << 6, daqmxRawData: 1 << 7 } as const;
const NO_RAW_DATA = 0xffffffff;
const SAME_AS_BEFORE = 0x00000000;
const DAQMX_FORMAT = 0x69120000;
const DAQMX_DIGITAL = 0x69130000;
const INCOMPLETE = 0xffffffffffffffffn;

/** The data type codes of the format. */
export const TDS = {
  void: 0, i8: 1, i16: 2, i32: 3, i64: 4, u8: 5, u16: 6, u32: 7, u64: 8, f32: 9, f64: 10, ext: 11,
  f32unit: 0x19, f64unit: 0x1a, extunit: 0x1b, string: 0x20, bool: 0x21, time: 0x44, fixedPoint: 0x4f,
  c64: 0x08000c, c128: 0x10000d,
} as const;

/** The type names LabFlow uses for the codes it can read and write. */
export type TdmsTypeName = 'i8' | 'i16' | 'i32' | 'i64' | 'u8' | 'u16' | 'u32' | 'u64' | 'f32' | 'f64' | 'string' | 'bool' | 'time' | 'c64' | 'c128';

const SIZE: Record<number, number> = {
  [TDS.i8]: 1, [TDS.i16]: 2, [TDS.i32]: 4, [TDS.i64]: 8, [TDS.u8]: 1, [TDS.u16]: 2, [TDS.u32]: 4, [TDS.u64]: 8,
  [TDS.f32]: 4, [TDS.f64]: 8, [TDS.f32unit]: 4, [TDS.f64unit]: 8, [TDS.bool]: 1, [TDS.time]: 16, [TDS.c64]: 8, [TDS.c128]: 16,
};

const NAME_OF: Record<number, TdmsTypeName> = {
  [TDS.i8]: 'i8', [TDS.i16]: 'i16', [TDS.i32]: 'i32', [TDS.i64]: 'i64', [TDS.u8]: 'u8', [TDS.u16]: 'u16', [TDS.u32]: 'u32',
  [TDS.u64]: 'u64', [TDS.f32]: 'f32', [TDS.f64]: 'f64', [TDS.f32unit]: 'f32', [TDS.f64unit]: 'f64', [TDS.string]: 'string',
  [TDS.bool]: 'bool', [TDS.time]: 'time', [TDS.c64]: 'c64', [TDS.c128]: 'c128',
};

export const CODE_OF: Record<TdmsTypeName, number> = {
  i8: TDS.i8, i16: TDS.i16, i32: TDS.i32, i64: TDS.i64, u8: TDS.u8, u16: TDS.u16, u32: TDS.u32, u64: TDS.u64,
  f32: TDS.f32, f64: TDS.f64, string: TDS.string, bool: TDS.bool, time: TDS.time, c64: TDS.c64, c128: TDS.c128,
};

/** A readable name for a type code, such as "f64" or "type 0x4f". */
export function typeName(code: number): string {
  return NAME_OF[code] ?? `type 0x${code.toString(16)}`;
}

export const isIntegerCode = (c: number): boolean => c >= TDS.i8 && c <= TDS.u64;
export const isFloatCode = (c: number): boolean => c === TDS.f32 || c === TDS.f64 || c === TDS.f32unit || c === TDS.f64unit;

// ---- time stamps --------------------------------------------------------------------------------------------------
// A time stamp is 16 bytes: positive fractions of a second (u64, units of 2^-64 s), then whole seconds since
// 1904-01-01 00:00:00 UTC (i64). LabFlow keeps times as milliseconds since 1970-01-01 UTC.

/** Seconds from 1904-01-01 to 1970-01-01, both UTC. */
export const EPOCH_1904_TO_1970_S = 2082844800;
const TWO_64 = 18446744073709551616;

export function timeFromParts(seconds: bigint, fraction: bigint): number {
  return (Number(seconds) - EPOCH_1904_TO_1970_S) * 1000 + (Number(fraction) / TWO_64) * 1000;
}

export function timeToParts(ms: number): { seconds: bigint; fraction: bigint } {
  if (!Number.isFinite(ms)) throw new Error(`A time stamp must be a finite time, got ${String(ms)}.`);
  const s = Math.floor(ms / 1000);
  const rest = ms / 1000 - s;   // in [0, 1)
  let fraction = BigInt(Math.round(rest * 2 ** 32)) << 32n;
  if (fraction >= 1n << 64n) fraction = (1n << 64n) - 1n;
  return { seconds: BigInt(s + EPOCH_1904_TO_1970_S), fraction };
}

// ---- paths ------------------------------------------------------------------------------------------------------

const quote = (name: string): string => `'${name.replace(/'/g, "''")}'`;

export function objectPath(group?: string | null, channel?: string | null): string {
  if (!group) {
    if (channel) throw new Error('A channel needs a group.');
    return '/';
  }
  return channel ? `/${quote(group)}/${quote(channel)}` : `/${quote(group)}`;
}

/** Splits an object path into its names: [] for the file, [group] or [group, channel]. */
export function splitPath(path: string): string[] {
  if (path === '/') return [];
  const names: string[] = [];
  let i = 0;
  while (i < path.length) {
    if (path[i] !== '/' || path[i + 1] !== "'") throw new Error(`The object path ${JSON.stringify(path)} is not a TDMS path.`);
    i += 2;
    let name = '';
    for (;;) {
      if (i >= path.length) throw new Error(`The object path ${JSON.stringify(path)} has an unclosed quote.`);
      if (path[i] === "'") {
        if (path[i + 1] === "'") { name += "'"; i += 2; continue; }
        i++;
        break;
      }
      name += path[i++];
    }
    names.push(name);
  }
  return names;
}

// ---- the model ---------------------------------------------------------------------------------------------------

export interface TdmsProperty { code: number; value: unknown }

/** A run of one channel's values somewhere in a file buffer. */
interface Piece {
  buf: Uint8Array;
  offset: number;
  count: number;
  /** Bytes from one value to the next (interleaved data); 0 means packed. */
  stride: number;
  le: boolean;
  code: number;
}

export interface TdmsObject {
  path: string;
  group: string | null;
  channel: string | null;
  properties: Map<string, TdmsProperty>;
  /** The channel's data type, once a segment gave it raw data. */
  code?: number;
  pieces: Piece[];
  length: number;
}

interface RawIndex { code: number; count: number; bytes: number }
interface ListEntry { path: string; index: RawIndex | null }

const utf8 = new TextDecoder('utf-8', { fatal: false });
const utf8enc = new TextEncoder();

class Cursor {
  private view: DataView;
  constructor(readonly buf: Uint8Array, public pos: number, readonly end: number, public le: boolean) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  need(n: number, what: string): void {
    if (this.pos + n > this.end) throw new TdmsFormatError(`The file ends inside ${what} at byte ${this.pos}.`);
  }
  u8(): number { this.need(1, 'a value'); return this.view.getUint8(this.pos++); }
  u32(): number { this.need(4, 'a value'); const v = this.view.getUint32(this.pos, this.le); this.pos += 4; return v; }
  u64(): bigint { this.need(8, 'a value'); const v = this.view.getBigUint64(this.pos, this.le); this.pos += 8; return v; }
  str(): string {
    const n = this.u32();
    this.need(n, 'a string');
    const s = utf8.decode(this.buf.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }
  value(code: number): unknown {
    if (code === TDS.string) return this.str();
    const size = SIZE[code];
    if (size === undefined) throw new TdmsFormatError(`A property has ${typeName(code)}, which LabFlow cannot read.`);
    this.need(size, 'a property value');
    const v = readValue(this.view, this.pos, code, this.le);
    this.pos += size;
    return v;
  }
}

export class TdmsFormatError extends Error {}

function readValue(view: DataView, at: number, code: number, le: boolean): unknown {
  switch (code) {
    case TDS.i8: return view.getInt8(at);
    case TDS.i16: return view.getInt16(at, le);
    case TDS.i32: return view.getInt32(at, le);
    case TDS.i64: return view.getBigInt64(at, le);
    case TDS.u8: return view.getUint8(at);
    case TDS.u16: return view.getUint16(at, le);
    case TDS.u32: return view.getUint32(at, le);
    case TDS.u64: return view.getBigUint64(at, le);
    case TDS.f32: case TDS.f32unit: return view.getFloat32(at, le);
    case TDS.f64: case TDS.f64unit: return view.getFloat64(at, le);
    case TDS.bool: return view.getUint8(at) !== 0;
    case TDS.time: {
      // Little-endian: fraction then seconds. Big-endian files store the seconds first.
      const fraction = le ? view.getBigUint64(at, true) : view.getBigUint64(at + 8, false);
      const seconds = le ? view.getBigInt64(at + 8, true) : view.getBigInt64(at, false);
      return timeFromParts(seconds, fraction);
    }
    case TDS.c64: return { re: view.getFloat32(at, le), im: view.getFloat32(at + 4, le) };
    case TDS.c128: return { re: view.getFloat64(at, le), im: view.getFloat64(at + 8, le) };
  }
  throw new TdmsFormatError(`LabFlow cannot read ${typeName(code)} values.`);
}

/**
 * Everything known about a TDMS file: its objects, their properties and where their values are. Feed it the file's
 * bytes with addSegments; a writer feeds it each segment it appends, so reads see the new values at once.
 */
export class TdmsModel {
  readonly objects = new Map<string, TdmsObject>();
  private list: ListEntry[] = [];
  private lastIndex = new Map<string, RawIndex>();
  /** Bytes read so far (the end of the last whole segment). */
  size = 0;
  /** Set when the last segment was cut short (a writer that never finished); its whole chunks are still read. */
  truncated = false;

  object(path: string): TdmsObject {
    let o = this.objects.get(path);
    if (!o) {
      const names = splitPath(path);
      o = { path, group: names[0] ?? null, channel: names[1] ?? null, properties: new Map(), pieces: [], length: 0 };
      this.objects.set(path, o);
    }
    return o;
  }

  /** Parses every segment in `buf` (a whole file, or bytes appended to the file already read). */
  addSegments(buf: Uint8Array): void {
    let pos = 0;
    while (pos < buf.length) {
      if (buf.length - pos < 28) throw new TdmsFormatError(`The file ends inside a segment lead-in at byte ${this.size + pos}.`);
      const tag = String.fromCharCode(buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]);
      if (tag !== TDMS_TAG) throw new TdmsFormatError(`No TDMS segment starts at byte ${this.size + pos} (found ${JSON.stringify(tag)}). This is not a TDMS file, or it is damaged.`);
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const toc = view.getUint32(pos + 4, true);
      const le = (toc & TOC.bigEndian) === 0;
      const version = view.getUint32(pos + 8, le);
      if (version !== 4712 && version !== 4713) throw new TdmsFormatError(`The segment at byte ${this.size + pos} has version ${version}; LabFlow reads versions 4712 and 4713.`);
      const next = view.getBigUint64(pos + 12, le);
      const rawOffset = Number(view.getBigUint64(pos + 20, le));
      const start = pos + 28;
      let end: number;
      if (next === INCOMPLETE || start + Number(next) > buf.length) {
        end = buf.length;
        this.truncated = true;
      } else end = start + Number(next);
      this.segment(buf, toc, le, start, end, rawOffset);
      pos = end;
    }
    this.size += buf.length;
  }

  private segment(buf: Uint8Array, toc: number, le: boolean, start: number, end: number, rawOffset: number): void {
    if (toc & TOC.daqmxRawData) throw new TdmsFormatError('This file holds DAQmx raw data, which LabFlow cannot read.');
    if (toc & TOC.metaData) {
      const list: ListEntry[] = toc & TOC.newObjList ? [] : this.list.map((e) => ({ ...e }));
      const c = new Cursor(buf, start, Math.min(end, start + rawOffset), le);
      const n = c.u32();
      for (let k = 0; k < n; k++) {
        const path = c.str();
        const obj = this.object(path);
        const head = c.u32();
        let index: RawIndex | null;
        if (head === NO_RAW_DATA) index = null;
        else if (head === SAME_AS_BEFORE) {
          index = this.lastIndex.get(path) ?? null;
          if (!index) throw new TdmsFormatError(`The object ${path} reuses a raw data index it never had.`);
        } else if (head === DAQMX_FORMAT || head === DAQMX_DIGITAL) {
          throw new TdmsFormatError(`The channel ${path} holds DAQmx raw data, which LabFlow cannot read.`);
        } else {
          const code = c.u32();
          const dim = c.u32();
          if (dim !== 1) throw new TdmsFormatError(`The channel ${path} has ${dim} dimensions; the format allows only 1.`);
          const count = Number(c.u64());
          let bytes: number;
          if (code === TDS.string) bytes = Number(c.u64());
          else {
            const size = SIZE[code];
            if (size === undefined) throw new TdmsFormatError(`The channel ${path} holds ${typeName(code)} values, which LabFlow cannot read.`);
            bytes = size * count;
          }
          index = { code, count, bytes };
          this.lastIndex.set(path, index);
        }
        if (index) {
          if (obj.code !== undefined && obj.code !== index.code && !(sameKind(obj.code, index.code))) {
            throw new TdmsFormatError(`The channel ${path} changes from ${typeName(obj.code)} to ${typeName(index.code)} values.`);
          }
          obj.code ??= index.code;
        }
        const at = list.findIndex((e) => e.path === path);
        if (at >= 0) list[at].index = index;
        else list.push({ path, index });
        const props = c.u32();
        for (let p = 0; p < props; p++) {
          const name = c.str();
          const code = c.u32();
          obj.properties.set(name, { code, value: c.value(code) });
        }
      }
      this.list = list;
    }
    if (!(toc & TOC.rawData)) return;
    const withData = this.list.filter((e): e is { path: string; index: RawIndex } => !!e.index && e.index.count > 0);
    if (!withData.length) return;
    const dataStart = start + rawOffset;
    const chunk = withData.reduce((s, e) => s + e.index.bytes, 0);
    if (chunk <= 0) return;
    const available = Math.max(0, end - dataStart);
    const chunks = Math.floor(available / chunk);
    const interleaved = (toc & TOC.interleaved) !== 0;
    if (interleaved && withData.some((e) => e.index.code === TDS.string)) throw new TdmsFormatError('Interleaved string data is not allowed by the format.');
    for (let ch = 0; ch < chunks; ch++) {
      const base = dataStart + ch * chunk;
      if (interleaved) {
        const row = withData.reduce((s, e) => s + SIZE[e.index.code], 0);
        let off = 0;
        for (const e of withData) {
          this.addPiece(e.path, { buf, offset: base + off, count: e.index.count, stride: row, le, code: e.index.code });
          off += SIZE[e.index.code];
        }
      } else {
        let off = base;
        for (const e of withData) {
          this.addPiece(e.path, { buf, offset: off, count: e.index.count, stride: 0, le, code: e.index.code });
          off += e.index.bytes;
        }
      }
    }
    // A last chunk cut short (a writer that stopped mid-write): keep the whole values that are there.
    let left = available - chunks * chunk;
    if (left <= 0) return;
    this.truncated = true;
    if (interleaved) return;
    let off = dataStart + chunks * chunk;
    for (const e of withData) {
      if (e.index.code === TDS.string) break;
      const size = SIZE[e.index.code];
      const n = Math.min(e.index.count, Math.floor(left / size));
      if (n > 0) this.addPiece(e.path, { buf, offset: off, count: n, stride: 0, le, code: e.index.code });
      if (n < e.index.count) break;
      off += e.index.bytes;
      left -= e.index.bytes;
    }
  }

  private addPiece(path: string, p: Piece): void {
    const o = this.object(path);
    o.pieces.push(p);
    o.length += p.count;
  }

  /** The channel's values from `offset`, at most `count` of them (all when count < 0). */
  read(path: string, offset = 0, count = -1): unknown[] {
    const o = this.objects.get(path);
    if (!o) return [];
    const out: unknown[] = [];
    let skip = Math.max(0, Math.floor(offset));
    let left = count < 0 ? Infinity : Math.floor(count);
    for (const p of o.pieces) {
      if (left <= 0) break;
      if (skip >= p.count) { skip -= p.count; continue; }
      const take = Math.min(p.count - skip, left);
      decodePiece(p, skip, take, out);
      left -= take;
      skip = 0;
    }
    return out;
  }
}

/** f32 and f32-with-unit (and the f64 pair) are the same values. */
function sameKind(a: number, b: number): boolean {
  const norm = (c: number) => (c === TDS.f32unit ? TDS.f32 : c === TDS.f64unit ? TDS.f64 : c);
  return norm(a) === norm(b);
}

function decodePiece(p: Piece, from: number, n: number, out: unknown[]): void {
  const view = new DataView(p.buf.buffer, p.buf.byteOffset, p.buf.byteLength);
  if (p.code === TDS.string) {
    // count u32 end offsets, then the UTF-8 bytes of every string, one after the other.
    const dataStart = p.offset + 4 * p.count;
    for (let i = from; i < from + n; i++) {
      const s = i === 0 ? 0 : view.getUint32(p.offset + 4 * (i - 1), p.le);
      const e = view.getUint32(p.offset + 4 * i, p.le);
      if (e < s || dataStart + e > p.buf.length) throw new TdmsFormatError('A string channel has a bad offset table.');
      out.push(utf8.decode(p.buf.subarray(dataStart + s, dataStart + e)));
    }
    return;
  }
  const size = SIZE[p.code];
  const step = p.stride || size;
  for (let i = from; i < from + n; i++) out.push(readValue(view, p.offset + i * step, p.code, p.le));
}

// ---- writing ------------------------------------------------------------------------------------------------------

class Writer {
  private chunks: Uint8Array[] = [];
  private cur = new Uint8Array(256);
  private view = new DataView(this.cur.buffer);
  private pos = 0;
  length = 0;
  private room(n: number): void {
    if (this.pos + n <= this.cur.length) return;
    this.chunks.push(this.cur.subarray(0, this.pos));
    this.cur = new Uint8Array(Math.max(256, n * 2, this.cur.length * 2));
    this.view = new DataView(this.cur.buffer);
    this.pos = 0;
  }
  u8(v: number): void { this.room(1); this.view.setUint8(this.pos, v); this.pos += 1; this.length += 1; }
  u32(v: number): void { this.room(4); this.view.setUint32(this.pos, v, true); this.pos += 4; this.length += 4; }
  u64(v: bigint | number): void { this.room(8); this.view.setBigUint64(this.pos, BigInt(v), true); this.pos += 8; this.length += 8; }
  bytes(b: Uint8Array): void { this.room(b.length); this.cur.set(b, this.pos); this.pos += b.length; this.length += b.length; }
  str(s: string): void { const b = utf8enc.encode(s); this.u32(b.length); this.bytes(b); }
  value(code: number, v: unknown): void {
    const size = SIZE[code];
    if (code === TDS.string) { this.str(String(v)); return; }
    if (size === undefined) throw new Error(`LabFlow cannot write ${typeName(code)} values.`);
    this.room(size);
    writeValue(this.view, this.pos, code, v);
    this.pos += size;
    this.length += size;
  }
  done(): Uint8Array {
    const all = [...this.chunks, this.cur.subarray(0, this.pos)];
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const c of all) { out.set(c, at); at += c.length; }
    return out;
  }
}

function writeValue(view: DataView, at: number, code: number, v: unknown): void {
  switch (code) {
    case TDS.i8: view.setInt8(at, Number(v)); return;
    case TDS.i16: view.setInt16(at, Number(v), true); return;
    case TDS.i32: view.setInt32(at, Number(v), true); return;
    case TDS.i64: view.setBigInt64(at, BigInt(v as bigint), true); return;
    case TDS.u8: view.setUint8(at, Number(v)); return;
    case TDS.u16: view.setUint16(at, Number(v), true); return;
    case TDS.u32: view.setUint32(at, Number(v), true); return;
    case TDS.u64: view.setBigUint64(at, BigInt(v as bigint), true); return;
    case TDS.f32: view.setFloat32(at, Number(v), true); return;
    case TDS.f64: view.setFloat64(at, Number(v), true); return;
    case TDS.bool: view.setUint8(at, v ? 1 : 0); return;
    case TDS.time: {
      const { seconds, fraction } = timeToParts(Number(v));
      view.setBigUint64(at, fraction, true);
      view.setBigInt64(at + 8, seconds, true);
      return;
    }
    case TDS.c64: { const c = v as { re: number; im: number }; view.setFloat32(at, c.re, true); view.setFloat32(at + 4, c.im, true); return; }
    case TDS.c128: { const c = v as { re: number; im: number }; view.setFloat64(at, c.re, true); view.setFloat64(at + 8, c.im, true); return; }
  }
  throw new Error(`LabFlow cannot write ${typeName(code)} values.`);
}

/** One object in a segment LabFlow writes. Values must already have the JS shape of their type. */
export interface SegmentObject {
  path: string;
  data?: { code: number; values: unknown[] };
  properties?: [name: string, prop: TdmsProperty][];
}

/**
 * Builds one little-endian segment with a new object list. Objects with data are written as one chunk, packed
 * (not interleaved), in the order given.
 */
export function encodeSegment(objects: SegmentObject[]): Uint8Array {
  const meta = new Writer();
  meta.u32(objects.length);
  const raw = new Writer();
  for (const o of objects) {
    meta.str(o.path);
    if (o.data && o.data.values.length) {
      const { code, values } = o.data;
      if (code === TDS.string) {
        const encoded = values.map((v) => utf8enc.encode(String(v)));
        const total = encoded.reduce((s, b) => s + b.length, 0) + 4 * encoded.length;
        meta.u32(28);
        meta.u32(code);
        meta.u32(1);
        meta.u64(values.length);
        meta.u64(total);
        let endOff = 0;
        for (const b of encoded) { endOff += b.length; raw.u32(endOff); }
        for (const b of encoded) raw.bytes(b);
      } else {
        if (SIZE[code] === undefined) throw new Error(`LabFlow cannot write ${typeName(code)} values.`);
        meta.u32(20);
        meta.u32(code);
        meta.u32(1);
        meta.u64(values.length);
        for (const v of values) raw.value(code, v);
      }
    } else meta.u32(NO_RAW_DATA);
    const props = o.properties ?? [];
    meta.u32(props.length);
    for (const [name, p] of props) {
      meta.str(name);
      meta.u32(p.code);
      meta.value(p.code, p.value);
    }
  }
  const metaBytes = meta.done();
  const rawBytes = raw.done();
  const head = new Writer();
  head.bytes(utf8enc.encode(TDMS_TAG));
  head.u32(TOC.metaData | TOC.newObjList | (rawBytes.length ? TOC.rawData : 0));
  head.u32(TDMS_VERSION);
  head.u64(metaBytes.length + rawBytes.length);
  head.u64(metaBytes.length);
  head.bytes(metaBytes);
  head.bytes(rawBytes);
  return head.done();
}

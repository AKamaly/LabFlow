// Type descriptors of real files (format notes: docs/interop/FORMAT-NOTES.md, section 4).
// The VCTP block is a u32 size then zlib. Inflated: u32 descriptor count, then each descriptor as
// u16 length (whole entry), u8 flags (0x40: a label follows the payload), u8 type code, payload [, label].
// After the descriptors: a u16 count and that many u16 descriptor indices (the "top" list).
// Heap objects carry a 1-based heap type index; it resolves through DTHP (u16 count, u16 first) as
// top[(first - 1) + (index - 1)].
//
// Payloads read here (observed): integers and floats (1 byte, then the label), enums (u16 count, Pascal names,
// 1 byte), boolean (nothing), string and path (u32), array (u16 dims, u32 per dim, u16 element index),
// cluster (u16 count, u16 per element), typedef (u32, u32 name count, Pascal names padded to even, then one
// nested descriptor). Labels are Pascal strings padded to an even length.
//
// LabVIEW is a trademark of National Instruments.
import { inflateSync } from 'node:zlib';
import type { DataType } from '../shared/types/datatype';
import { Bytes, InteropError, decodeMacRoman } from './bytes';
import { sectionOf, type RsrcFile } from './rsrc';

export interface LvTypeDesc {
  index: number;
  code: number;
  flags: number;
  label?: string;
  /** For arrays: the element descriptor index and dimension count. */
  elem?: number;
  dims?: number;
  /** For clusters: element descriptor indices. */
  fields?: number[];
  /** Enum item names. */
  items?: string[];
  /** Typedef: the qualified name parts and the nested descriptor. Class refnums: the class's qualified name. */
  names?: string[];
  inner?: LvTypeDesc;
  /** Refnums (code 0x70): the kind of reference (FORMAT-NOTES.md 3.8.4). */
  refKind?: number;
}

/** Refnum kinds read here (FORMAT-NOTES.md 3.8.4; names are ours, from the labels these refnums carry). */
export const REF = { visa: 0x0e, notifier: 0x11, queue: 0x12, userEvent: 0x19, lvClass: 0x1e } as const;
const REF_WITH_ELEMENT = new Set<number>([REF.notifier, REF.queue, REF.userEvent]);

export interface LvTypes {
  descs: LvTypeDesc[];
  top: number[];
  /** First top index used by heap type indices (1-based), from DTHP. */
  heapFirst: number;
  warnings: string[];
  /**
   * The data type of a class, by its qualified name (`Lib.lvlib`, `Name.lvclass`), when the caller can read the
   * class's private data. Without it a class reads as void.
   */
  classType?: (names: string[]) => DataType | undefined;
}

/**
 * Numeric codes to LabFlow kinds, one for one (FORMAT-NOTES.md 3.8.3). Complex extended has no LabFlow kind of its
 * own and reads as complex double, as extended itself is a double in LabFlow (src/shared/types/numeric.ts).
 */
const NUMERIC: Record<number, DataType['k']> = {
  0x01: 'i8', 0x02: 'i16', 0x03: 'i32', 0x04: 'i64', 0x05: 'u8', 0x06: 'u16', 0x07: 'u32', 0x08: 'u64',
  0x09: 'f32', 0x0a: 'f64', 0x0b: 'ext', 0x0c: 'c64', 0x0d: 'c128', 0x0e: 'c128',
};
/** Byte widths of the numeric codes, as flattened data (a complex number is its real part, then its imaginary). */
export const NUMERIC_WIDTH: Record<number, number> = {
  0x01: 1, 0x02: 2, 0x03: 4, 0x04: 8, 0x05: 1, 0x06: 2, 0x07: 4, 0x08: 8, 0x09: 4, 0x0a: 8, 0x0b: 16, 0x0c: 8, 0x0d: 16,
};
export const SIGNED_CODES = new Set([0x01, 0x02, 0x03, 0x04]);

function pascal(b: Bytes, at: number): { text: string; next: number } {
  const n = b.u8At(at);
  return { text: decodeMacRoman(b.slice(at + 1, n)), next: at + 1 + n };
}

/**
 * The label at the end of a descriptor whose payload is not read in full: the last Pascal string of printable
 * characters that ends at the end, or one byte before a zero pad byte.
 */
function trailingLabel(b: Bytes, from: number, end: number): string | undefined {
  for (let n = 1; n < 256; n++) {
    for (const pad of [0, 1]) {
      const at = end - pad - 1 - n;
      if (at < from || (pad && b.u8At(end - 1) !== 0) || b.u8At(at) !== n) continue;
      let ok = true;
      for (let i = at + 1; i <= at + n && ok; i++) ok = b.u8At(i) >= 0x20;
      if (ok) return decodeMacRoman(b.slice(at + 1, n));
    }
  }
  return undefined;
}

/** A refnum's payload (FORMAT-NOTES.md 3.8.4): its kind, an element type for queues and the like, a class name. */
function parseRefnum(b: Bytes, d: LvTypeDesc, p: number, end: number): void {
  if (p + 2 > end) return;
  d.refKind = b.u16(p);
  if (REF_WITH_ELEMENT.has(d.refKind) && p + 6 <= end && b.u16(p + 2) >= 1) d.elem = b.u16(p + 4);
  if (d.refKind === REF.lvClass && p + 5 <= end) {
    const total = b.u8At(p + 4);
    let q = p + 5;
    const stop = Math.min(end, q + total);
    d.names = [];
    while (q < stop) {
      const n = b.u8At(q);
      if (n === 0 || q + 1 + n > stop) break;
      d.names.push(decodeMacRoman(b.slice(q + 1, n)));
      q += 1 + n;
    }
  }
  if (d.flags & 0x40) d.label = trailingLabel(b, p + 2, end);
}

function parseDesc(b: Bytes, start: number, index: number, bound?: number): { d: LvTypeDesc; end: number } {
  const len = b.u16(start);
  // A descriptor nested in a typedef ends where the typedef ends: its own first u16 is not a length that fits
  // (FORMAT-NOTES.md 3.8.5), so the caller gives the bound.
  if (bound === undefined && len < 4) throw new InteropError(`Type descriptor ${index} has a length of ${len}.`);
  const end = bound ?? start + len;
  b.need(start, end - start);
  const flags = b.u8At(start + 2);
  const code = b.u8At(start + 3);
  const d: LvTypeDesc = { index, code, flags };
  let p = start + 4;
  if (code >= 0x01 && code <= 0x0e) p += 1;
  else if (code >= 0x15 && code <= 0x17) {
    const n = b.u16(p);
    p += 2;
    d.items = [];
    for (let i = 0; i < n; i++) {
      const s = pascal(b, p);
      d.items.push(s.text);
      p = s.next;
    }
    p += 1;
  } else if (code === 0x30 || code === 0x32) p += 4;
  else if (code === 0x40) {
    const dims = b.u16(p);
    p += 2 + 4 * dims;
    d.dims = dims;
    d.elem = b.u16(p);
    p += 2;
  } else if (code === 0x50) {
    const n = b.u16(p);
    p += 2;
    d.fields = [];
    for (let i = 0; i < n; i++, p += 2) d.fields.push(b.u16(p));
  } else if (code === 0x70) {
    parseRefnum(b, d, p, end);
    return { d, end };
  } else if (code === 0xf1) {
    const count = b.u32(p + 4);
    p += 8;
    d.names = [];
    const namesAt = p;
    for (let i = 0; i < count && p < end; i++) {
      const s = pascal(b, p);
      d.names.push(s.text);
      p = s.next;
    }
    // The nested descriptor follows the names directly, with no pad byte (4291 typedefs in the set: without a pad
    // the flags and type code read as valid in every one; with one, 1752 with an odd name length did not).
    void namesAt;
    if (p + 4 <= end) {
      try {
        d.inner = parseDesc(b, p, index, end).d;
      } catch {
        // A damaged nested descriptor leaves the typedef opaque.
      }
    }
    return { d, end };
  }
  if (flags & 0x40 && p < end) {
    try {
      const s = pascal(b, p);
      if (s.next <= end + 1) d.label = s.text;
    } catch {
      // No readable label.
    }
  }
  return { d, end };
}

/** Reads VCTP and DTHP. Returns undefined when the file has no VCTP block. */
export function readLvTypes(f: RsrcFile): LvTypes | undefined {
  const vctp = sectionOf(f, 'VCTP');
  if (!vctp) return undefined;
  const warnings: string[] = [];
  const raw = new Bytes(vctp.data, 'type list');
  const size = raw.u32(0);
  let inflated: Uint8Array;
  try {
    inflated = new Uint8Array(inflateSync(vctp.data.subarray(4), { maxOutputLength: 64 * 1024 * 1024 }));
  } catch (e) {
    throw new InteropError(`The type list could not be decompressed: ${(e as Error).message}`);
  }
  if (inflated.length !== size) warnings.push(`The type list says ${size} bytes but inflates to ${inflated.length}.`);
  const b = new Bytes(inflated, 'type list');
  const n = b.u32(0);
  let p = 4;
  const descs: LvTypeDesc[] = [];
  for (let i = 0; i < n; i++) {
    const { d, end } = parseDesc(b, p, i);
    descs.push(d);
    p = end;
  }
  const top: number[] = [];
  if (p + 2 <= b.length) {
    const m = b.u16(p);
    p += 2;
    for (let i = 0; i < m && p + 2 <= b.length; i++) {
      let v = b.u16(p);
      p += 2;
      if (v & 0x8000) {
        v = ((v & 0x7fff) << 16) | b.u16(p);
        p += 2;
      }
      top.push(v);
    }
  }
  const dthp = sectionOf(f, 'DTHP');
  const heapFirst = dthp && dthp.data.length >= 4 ? (dthp.data[2] << 8) | dthp.data[3] : 1;
  return { descs, top, heapFirst, warnings };
}

/** The descriptor a heap type index points at. */
export function heapDesc(t: LvTypes, heapIndex: number): LvTypeDesc | undefined {
  const at = t.heapFirst - 1 + heapIndex - 1;
  const di = t.top[at];
  return di === undefined ? undefined : t.descs[di];
}

/** The descriptor behind typedefs. */
export function bare(d: LvTypeDesc | undefined): LvTypeDesc | undefined {
  let x = d;
  for (let i = 0; x && x.code === 0xf1 && i < 16; i++) x = x.inner;
  return x;
}

/** A LabFlow data type for a descriptor. Unknown codes read as void. */
export function lvDataType(t: LvTypes, d: LvTypeDesc | undefined, depth = 0): DataType {
  const x = bare(d);
  if (!x || depth > 32) return { k: 'void' };
  const k = NUMERIC[x.code];
  if (k) return { k } as DataType;
  switch (x.code) {
    case 0x15: case 0x16: case 0x17: return { k: 'enum', items: [...(x.items ?? [])] };
    case 0x21: return { k: 'bool' };
    case 0x30: return { k: 'string' };
    case 0x32: return { k: 'path' };
    case 0x40: {
      const of = lvDataType(t, t.descs[x.elem ?? -1], depth + 1);
      if ((x.dims ?? 1) > 1) {
        let a: DataType = of;
        for (let i = 0; i < (x.dims ?? 1); i++) a = { k: 'array', of: a };
        return a;
      }
      return { k: 'array', of };
    }
    case 0x50: {
      const fields = (x.fields ?? []).map((fi, i) => {
        const fd = t.descs[fi];
        // An element with no label (or an empty one) is named by its position.
        return { name: fd?.label || bare(fd)?.label || `field${i + 1}`, type: lvDataType(t, fd, depth + 1) };
      });
      const [s, c, src] = fields;
      if (fields.length === 3 && s.name === 'status' && s.type.k === 'bool' && c.name === 'code' && c.type.k === 'i32'
        && src.name === 'source' && src.type.k === 'string') return { k: 'error' };
      return { k: 'record', fields };
    }
    case 0x53: return { k: 'variant' };
    case 0x70: return refnumType(t, x, depth);
    default: return { k: 'void' };
  }
}

function refnumType(t: LvTypes, x: LvTypeDesc, depth: number): DataType {
  const of = () => lvDataType(t, t.descs[x.elem ?? -1], depth + 1);
  switch (x.refKind) {
    case REF.visa: return { k: 'session' };
    case REF.queue: return { k: 'queue', of: of() };
    case REF.notifier: return { k: 'notifier', of: of() };
    case REF.userEvent: return { k: 'userEvent', of: of() };
    case REF.lvClass: return (x.names?.length ? t.classType?.(x.names) : undefined) ?? { k: 'void' };
    default: return { k: 'void' };
  }
}

/** Decodes flattened data (big-endian) of a descriptor. Returns undefined when the layout is not handled. */
export function lvValue(t: LvTypes, d: LvTypeDesc | undefined, data: Uint8Array): { value: unknown; used: number } | undefined {
  const x = bare(d);
  if (!x) return undefined;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const need = (n: number) => n <= data.length;
  const w = NUMERIC_WIDTH[x.code];
  if (w !== undefined) {
    if (!need(w)) return undefined;
    switch (x.code) {
      case 0x01: return { value: dv.getInt8(0), used: 1 };
      case 0x02: return { value: dv.getInt16(0), used: 2 };
      case 0x03: return { value: dv.getInt32(0), used: 4 };
      case 0x04: return { value: dv.getBigInt64(0), used: 8 };
      case 0x05: return { value: dv.getUint8(0), used: 1 };
      case 0x06: return { value: dv.getUint16(0), used: 2 };
      case 0x07: return { value: dv.getUint32(0), used: 4 };
      case 0x08: return { value: dv.getBigUint64(0), used: 8 };
      case 0x09: return { value: dv.getFloat32(0), used: 4 };
      case 0x0a: return { value: dv.getFloat64(0), used: 8 };
      case 0x0c: return { value: { re: dv.getFloat32(0), im: dv.getFloat32(4) }, used: 8 };
      case 0x0d: return { value: { re: dv.getFloat64(0), im: dv.getFloat64(8) }, used: 16 };
      default: return undefined;
    }
  }
  if (x.code >= 0x15 && x.code <= 0x17) {
    const n = x.code === 0x15 ? 1 : x.code === 0x16 ? 2 : 4;
    if (!need(n)) return undefined;
    return { value: n === 1 ? dv.getUint8(0) : n === 2 ? dv.getUint16(0) : dv.getUint32(0), used: n };
  }
  if (x.code === 0x21) return need(1) ? { value: data[0] !== 0, used: 1 } : undefined;
  if (x.code === 0x30) {
    if (!need(4)) return undefined;
    const n = dv.getUint32(0);
    if (!need(4 + n)) return undefined;
    return { value: decodeMacRoman(data.subarray(4, 4 + n)), used: 4 + n };
  }
  if (x.code === 0x40 && (x.dims ?? 1) === 1) {
    if (!need(4)) return undefined;
    const n = dv.getUint32(0);
    let p = 4;
    const out: unknown[] = [];
    for (let i = 0; i < n; i++) {
      const e = lvValue(t, t.descs[x.elem ?? -1], data.subarray(p));
      if (!e) return undefined;
      out.push(e.value);
      p += e.used;
    }
    return { value: out, used: p };
  }
  if (x.code === 0x50) {
    const type = lvDataType(t, x);
    let p = 0;
    const vals: unknown[] = [];
    for (const fi of x.fields ?? []) {
      const e = lvValue(t, t.descs[fi], data.subarray(p));
      if (!e) return undefined;
      vals.push(e.value);
      p += e.used;
    }
    if (type.k === 'error') return { value: { status: vals[0], code: vals[1], source: vals[2] }, used: p };
    if (type.k !== 'record') return undefined;
    const rec: Record<string, unknown> = {};
    type.fields.forEach((f, i) => (rec[f.name] = vals[i]));
    return { value: rec, used: p };
  }
  return undefined;
}

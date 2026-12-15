// The object heap reader for real files (format notes: docs/interop/FORMAT-NOTES.md, section 3).
// A panel or diagram heap section is a u32 size, then one zlib stream. The inflated stream starts with a u32 that
// gives the length of what follows it, then a flat run of tag records that nest by open and close records.
//
// Record layout (observed in 3306 of 3306 "b" heap sections of the public set, see FORMAT-NOTES.md 3.2):
//   u16 command: bits 15-13 size code, bit 12 "has attributes", bits 11-10 scope (0 open, 1 leaf, 2 close),
//                bits 9-0 tag (0x3FF: the tag follows as an i32)
//   attributes (when bit 12 is set): a count, then per attribute an i8 type and an i16 value (-32768: an i32 follows)
//   content: size code 0 none, 1-5 that many bytes, 6 a length then the bytes, 7 none (a flag record)
//   lengths: u8 below 0xFE; 0xFF then u16; 0xFE then u32
//
// This reader only turns bytes into a tree. What tags and classes mean lives in lvnames.ts and lvdecode.ts.
//
// LabVIEW is a trademark of National Instruments.
import { inflateSync } from 'node:zlib';
import { Cursor, InteropError } from './bytes';
import type { HeapCodecTable, HeapNode } from './format';

/** System attribute types (observed): -2 class, -3 object id, -5 element count, -6 index within a list. */
export const ATTR_CLASS = -2;
export const ATTR_UID = -3;
export const ATTR_COUNT = -5;
export const ATTR_INDEX = -6;

export interface LvNode {
  tag: number;
  /** Byte offset of the record in the inflated heap. */
  at: number;
  attrs: Record<number, number>;
  content?: Uint8Array;
  /** Size code 7: a record with no content that still carries meaning (a set flag). */
  flag?: boolean;
  kids: LvNode[];
}

export interface LvHeapOptions { maxInflated?: number; maxNodes?: number; maxDepth?: number }

/** Inflates a heap section: u32 size, then zlib. Returns the inflated bytes. */
export function inflateHeapSection(section: Uint8Array, maxInflated = 256 * 1024 * 1024): Uint8Array {
  if (section.length < 4) throw new InteropError('The heap section is too short to hold its size.');
  const c = new Cursor(section, 'heap section');
  const size = c.u32();
  let out: Uint8Array;
  try {
    out = new Uint8Array(inflateSync(section.subarray(4), { maxOutputLength: maxInflated }));
  } catch (e) {
    throw new InteropError(`The heap could not be decompressed: ${(e as Error).message}`);
  }
  if (out.length !== size) throw new InteropError(`The heap is damaged: its size says ${size} bytes but it inflates to ${out.length}.`);
  return out;
}

interface RawRecord { at: number; tag: number; scope: number; attrs: Record<number, number>; content?: Uint8Array; flag: boolean }

function readLength(c: Cursor): number {
  const b = c.u8();
  if (b < 0xfe) return b;
  return b === 0xff ? c.u16() : c.u32();
}

function readRecord(c: Cursor): RawRecord {
  const at = c.pos;
  const cmd = c.u16();
  const size = cmd >> 13;
  const hasAttrs = (cmd >> 12) & 1;
  const scope = (cmd >> 10) & 3;
  let tag = cmd & 0x3ff;
  if (tag === 0x3ff) tag = c.i32();
  if (scope === 3) throw new InteropError(`The heap has a record with an unknown scope at byte ${at}.`);
  const attrs: Record<number, number> = {};
  if (hasAttrs) {
    const n = readLength(c);
    for (let i = 0; i < n; i++) {
      const t = (c.u8() << 24) >> 24;
      let v = (c.u16() << 16) >> 16;
      if (v === -0x8000) v = c.i32();
      attrs[t] = v;
    }
  }
  let content: Uint8Array | undefined;
  if (size >= 1 && size <= 5) content = c.bytes(size);
  else if (size === 6) content = c.bytes(readLength(c));
  return { at, tag, scope, attrs, content, flag: size === 7 };
}

/** Reads an inflated heap into a tree. The synthetic root has tag -1. */
export function parseLvHeap(inflated: Uint8Array, opts: LvHeapOptions = {}): LvNode {
  const maxNodes = opts.maxNodes ?? 2_000_000;
  const maxDepth = opts.maxDepth ?? 512;
  const c = new Cursor(inflated, 'heap');
  if (inflated.length < 4) throw new InteropError('The heap is too short to hold its length.');
  const declared = c.u32();
  if (declared !== inflated.length - 4) throw new InteropError(`The heap is damaged: it says ${declared} bytes but holds ${inflated.length}.`);
  const root: LvNode = { tag: -1, at: 0, attrs: {}, kids: [] };
  const stack: LvNode[] = [root];
  let nodes = 0;
  while (!c.done) {
    const r = readRecord(c);
    if (r.scope === 2) {
      const top = stack.pop();
      if (!top || stack.length === 0) throw new InteropError(`The heap closes more objects than it opens (byte ${r.at}).`);
      if (top.tag !== r.tag) throw new InteropError(`The heap closes tag ${r.tag} but tag ${top.tag} is open (byte ${r.at}).`);
      continue;
    }
    if (++nodes > maxNodes) throw new InteropError(`The heap has more than ${maxNodes} records.`);
    const n: LvNode = { tag: r.tag, at: r.at, attrs: r.attrs, kids: [] };
    if (r.content) n.content = r.content;
    if (r.flag) n.flag = true;
    stack[stack.length - 1].kids.push(n);
    if (r.scope === 0) {
      stack.push(n);
      if (stack.length > maxDepth) throw new InteropError(`The heap nests deeper than ${maxDepth} objects.`);
    }
  }
  if (stack.length !== 1) throw new InteropError(`The heap ends inside ${stack.length - 1} open objects.`);
  return root;
}

/** Inflates and reads a heap section. */
export function readLvHeap(section: Uint8Array, opts: LvHeapOptions = {}): LvNode {
  return parseLvHeap(inflateHeapSection(section, opts.maxInflated), opts);
}

// ---- Tree helpers -------------------------------------------------------------------

export const kid = (n: LvNode | undefined, tag: number): LvNode | undefined => n?.kids.find((k) => k.tag === tag);
export const kidsOf = (n: LvNode | undefined, tag: number): LvNode[] => (n ? n.kids.filter((k) => k.tag === tag) : []);
export const cls = (n: LvNode | undefined): number | undefined => n?.attrs[ATTR_CLASS];
export const uid = (n: LvNode | undefined): number | undefined => n?.attrs[ATTR_UID];

/** Every node below `n` (not `n` itself) for which `pred` holds, in stream order. */
export function findAll(n: LvNode, pred: (k: LvNode) => boolean, out: LvNode[] = []): LvNode[] {
  for (const k of n.kids) {
    if (pred(k)) out.push(k);
    findAll(k, pred, out);
  }
  return out;
}

/** Content as an unsigned big-endian integer (up to 6 bytes), or undefined. */
export function uintOf(n: LvNode | undefined): number | undefined {
  const b = n?.content;
  if (!b || b.length === 0 || b.length > 6) return undefined;
  let v = 0;
  for (const x of b) v = v * 256 + x;
  return v;
}

/** Content as a signed big-endian integer (1, 2 or 4 bytes), or undefined. */
export function intOf(n: LvNode | undefined): number | undefined {
  const b = n?.content;
  if (!b) return undefined;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length === 1) return dv.getInt8(0);
  if (b.length === 2) return dv.getInt16(0);
  if (b.length === 4) return dv.getInt32(0);
  return uintOf(n);
}

/** Bounds content (four i16: top, left, bottom, right), or undefined. */
export function rectOf(n: LvNode | undefined): { top: number; left: number; bottom: number; right: number } | undefined {
  const b = n?.content;
  if (!b || b.length !== 8) return undefined;
  const dv = new DataView(b.buffer, b.byteOffset, 8);
  return { top: dv.getInt16(0), left: dv.getInt16(2), bottom: dv.getInt16(4), right: dv.getInt16(6) };
}

// ---- The generic heap reader (heap.ts) ---------------------------------------------------

function toHeapNode(n: LvNode): HeapNode {
  const attrs: Record<string, unknown> = {};
  for (const [t, v] of Object.entries(n.attrs)) attrs[`attr:${t}`] = v;
  if (n.content) attrs.content = n.content;
  if (n.flag) attrs.flag = true;
  return { classId: n.tag, attrs, children: n.kids.map(toHeapNode) };
}

/** A codec table for heap.ts: readHeap hands the section to this reader and gets a tree keyed by tag. */
export function lvHeapCodecs(): HeapCodecTable {
  return {
    id: 'lv-heap-b', compression: 'none', framing: null, classes: {},
    tree: (section, maxInflated) => {
      const root = readLvHeap(section, { maxInflated });
      return { classId: -1, attrs: {}, children: root.kids.map(toHeapNode) };
    },
  };
}

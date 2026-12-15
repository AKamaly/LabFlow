// Our own writer for synthetic files in the real-file layout read by src/interop/lv*.ts: object heaps (FPHb, BDHb),
// type lists (VCTP, DTHP) and the six-bit text of a class's binary property. It writes only the layout facts recorded
// in docs/interop/FORMAT-NOTES.md, from plain JS descriptions. Everything it writes is synthetic; no public file is
// copied.
//
// LabVIEW is a trademark of National Instruments.
import { deflateSync } from 'node:zlib';
import { ATTR_CLASS, ATTR_UID } from '../../../src/interop/lvheap';
import { C, T } from '../../../src/interop/lvnames';
import { makeRsrc, pascalString, type RsrcSectionSpec } from './make-rsrc';

/** A heap object: tag, optional class and id, other attributes, content, children. */
export interface HNode { tag: number; cls?: number; uid?: number; attrs?: [number, number][]; content?: number[]; flag?: boolean; kids?: HNode[] }

function rec(n: HNode, scope: 0 | 1 | 2): number[] {
  const attrs: [number, number][] = scope === 2 ? [] : [...(n.cls !== undefined ? [[ATTR_CLASS, n.cls] as [number, number]] : []),
    ...(n.uid !== undefined ? [[ATTR_UID, n.uid] as [number, number]] : []), ...(n.attrs ?? [])];
  const c = scope === 2 ? undefined : n.content;
  let size = 0;
  if (scope !== 2 && n.flag) size = 7;
  else if (c && c.length >= 1 && c.length <= 5) size = c.length;
  else if (c) size = 6;
  const tag = n.tag < 0x3ff ? n.tag : 0x3ff;
  const cmd = (size << 13) | ((attrs.length ? 1 : 0) << 12) | (scope << 10) | tag;
  const out = [cmd >> 8, cmd & 255];
  if (tag === 0x3ff) out.push((n.tag >>> 24) & 255, (n.tag >>> 16) & 255, (n.tag >>> 8) & 255, n.tag & 255);
  if (attrs.length) {
    out.push(attrs.length);
    for (const [t, v] of attrs) {
      if (v >= -0x7fff && v <= 0x7fff) out.push(t & 255, (v >> 8) & 255, v & 255);
      else out.push(t & 255, 0x80, 0x00, (v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    }
  }
  if (c && size === 6) {
    if (c.length < 0xfe) out.push(c.length);
    else out.push(0xff, (c.length >> 8) & 255, c.length & 255);
  }
  if (c) out.push(...c);
  return out;
}

function encode(n: HNode): number[] {
  if (!n.kids) return rec(n, 1);
  return [...rec(n, 0), ...n.kids.flatMap(encode), ...rec(n, 2)];
}

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >> 8) & 255, n & 255];

/** A heap section: u32 inflated size, then zlib of (u32 length, records). */
export function heapSection(nodes: HNode[]): Uint8Array {
  const body = nodes.flatMap(encode);
  const raw = Uint8Array.from([...u32(body.length), ...body]);
  return Uint8Array.from([...u32(raw.length), ...deflateSync(raw)]);
}

// ---- Heap objects -------------------------------------------------------------------------

export const leaf = (tag: number, content: number[]): HNode => ({ tag, content });
export const i16s = (...v: number[]): number[] => v.flatMap((x) => u16(x & 0xffff));
/** An object reference: an untyped object that only names another object's id. */
export const ref = (uid: number): HNode => ({ tag: T.object, uid });
export const list = (tag: number, kids: HNode[]): HNode => ({ tag, kids });

/**
 * A node terminal (class 21). `wiredIn` sets bit 0x8000 (set only on wired sinks); `out` sets bit 0 of the inner
 * object's flags (outputs). `inner` adds tags to the inner object (type index, slot, bounds).
 */
export function term(uid: number, o: { wiredIn?: boolean; out?: boolean; innerCls?: number; innerUid?: number; inner?: HNode[] }): HNode {
  const innerKids: HNode[] = [...(o.out ? [leaf(T.flags, [0x01])] : []), ...(o.inner ?? [])];
  return { tag: T.object, cls: C.term, uid, kids: [leaf(T.flags, u32(o.wiredIn ? 0x8000 : 0)),
    { tag: T.owner, cls: o.innerCls ?? 48, uid: o.innerUid, kids: innerKids }] };
}

/** A wire (class 23): the source terminal id, then the sinks. */
export const wire = (uid: number, from: number, ...to: number[]): HNode =>
  ({ tag: T.object, cls: C.wire, uid, kids: [list(T.termList, [ref(from), ...to.map(ref)])] });

/** A frame: node list, a plane with its terminal list (panel terminals, constants), wire list. */
export function frame(uid: number, o: { nodes?: HNode[]; plane?: HNode[]; wires?: HNode[] }): HNode {
  return { tag: T.object, cls: C.frame, uid, kids: [list(T.nodeList, o.nodes ?? []),
    list(T.planes, [{ tag: T.object, cls: C.plane, uid: uid + 1, kids: [list(T.termList, o.plane ?? [])] }]),
    list(T.wireList, o.wires ?? [])] };
}

/** The diagram root: the top object holding one frame's contents. */
export function diagramHeap(top: { nodes?: HNode[]; plane?: HNode[]; wires?: HNode[] }): Uint8Array {
  const f = frame(1, top);
  return heapSection([{ tag: T.topObject, cls: C.frame, uid: 1, kids: f.kids }]);
}

/** A panel with no objects and no connector. */
export function emptyPanelHeap(): Uint8Array {
  return heapSection([{ tag: T.object, cls: 1, uid: 1, kids: [list(T.nodeList, [])] }]);
}

// ---- Types --------------------------------------------------------------------------------

/** One type descriptor: u16 length, flags (0x40 when labelled), code, payload, label padded to even. */
export function desc(code: number, payload: number[] = [], label?: string): number[] {
  const lab = label === undefined ? [] : [...pascalString(label)];
  let body = [code, ...payload, ...lab];
  if ((body.length + 3) % 2) body = [...body, 0];
  const len = 3 + body.length;
  return [...u16(len), label === undefined ? 0 : 0x40, ...body];
}
export const numDesc = (code: number, label?: string): number[] => desc(code, [0], label);
export const clusterDesc = (fields: number[], label?: string): number[] => desc(0x50, [...u16(fields.length), ...fields.flatMap(u16)], label);
/** A class refnum (code 0x70, kind 0x1e) naming the class by its qualified name parts. */
export function classRefDesc(names: string[], label?: string): number[] {
  const parts = names.flatMap((n) => [...pascalString(n)]);
  return desc(0x70, [...u16(0x1e), ...u16(0), parts.length + 1, ...parts, 0], label);
}
/** A typedef (code 0xF1) wrapping a nested descriptor, named by its qualified name parts. */
export function typedefDesc(names: string[], inner: number[]): number[] {
  // The nested descriptor follows the names directly, with no pad byte (FORMAT-NOTES.md 3.8.5).
  const parts = names.flatMap((n) => [...pascalString(n)]);
  const body = [0xf1, ...u32(0), ...u32(names.length), ...parts, ...inner];
  const len = 3 + body.length + ((3 + body.length) % 2);
  return [...u16(len), 0, ...body, ...((3 + body.length) % 2 ? [0] : [])];
}

/** VCTP: u32 size, then zlib of (u32 count, descriptors, u16 top count, u16 indices). */
export function vctpSection(descs: number[][], top: number[]): Uint8Array {
  const raw = Uint8Array.from([...u32(descs.length), ...descs.flat(), ...u16(top.length), ...top.flatMap(u16)]);
  return Uint8Array.from([...u32(raw.length), ...deflateSync(raw)]);
}

/** DTHP: u16 count, u16 first. Heap type index h then names top[h - 1]. */
export const dthpSection = (count: number): Uint8Array => Uint8Array.from([...u16(count), ...u16(1)]);

/** A resource file holding the given sections (one section per block). */
export function lvFile(sections: Record<string, Uint8Array>, fileType = 'LVIN'): Uint8Array {
  return makeRsrc({ fileType, creator: 'LBVW', blocks: Object.entries(sections).map(([type, data]) => ({ type,
    sections: [{ id: 0, data } as RsrcSectionSpec] })) });
}

/** The six-bit text of a binary class property: '!' is 0, most significant bit first. */
export function binText(bytes: Uint8Array): string {
  let bits = 0;
  let n = 0;
  let out = '';
  for (const b of bytes) {
    bits = (bits << 8) | b;
    n += 8;
    while (n >= 6) {
      n -= 6;
      out += String.fromCharCode(0x21 + ((bits >> n) & 63));
    }
    bits &= (1 << n) - 1;
  }
  if (n) out += String.fromCharCode(0x21 + ((bits << (6 - n)) & 63));
  return out;
}

/** A .lvclass file whose private data control holds `fields` (descriptor bytes) in a cluster typedef named after it. */
export function lvclassXml(name: string, fields: number[][]): string {
  const descs = [...fields, typedefDesc([`${name}.lvclass`, `${name}.ctl`], clusterDesc(fields.map((_, k) => k), 'Cluster of class private data'))];
  const ctl = lvFile({ VCTP: vctpSection(descs, [descs.length - 1]) }, 'LVCC');
  const header = [0x17, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x02];
  const text = binText(Uint8Array.from([...header, ...ctl])).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version='1.0' encoding='UTF-8'?>\n<LVClass LVVersion="20008000">\n\t<Property Name="NI.LVClass.FlattenedPrivateDataCTL" Type="Bin">${text}</Property>\n</LVClass>\n`;
}

/** A link section (LIbd, LIfp, LIvi): per link a type code, the file name and a PTH0 path of `kind` (1 relative). */
export function linkSection(links: { name: string; kind?: number; path: string[] }[]): Uint8Array {
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const out = [0, 1, ...ascii('BDHP')];
  for (const l of links) {
    const body = [...u16(l.kind ?? 1), ...u16(l.path.length), ...l.path.flatMap((p) => [...pascalString(p)])];
    out.push(...ascii('IUVI'), ...u32(0), ...pascalString(l.name), 0, ...ascii('PTH0'), ...u32(body.length), ...body, ...u32(2), 0, 0);
  }
  return Uint8Array.from(out);
}

/** The password block of a VI with no password: the MD5 digest of the empty string (FORMAT-NOTES.md 2.1). */
export const noPasswordSection = (): Uint8Array => Uint8Array.from(Buffer.from('d41d8cd98f00b204e9800998ecf8427e', 'hex'));

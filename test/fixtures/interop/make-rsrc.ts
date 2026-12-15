// Our own RSRC writer. It builds synthetic resource-container files from a plain JS description, so the reader in
// src/interop/rsrc.ts can be tested by round trip without any real VI. It writes only the container facts recorded
// in docs/interop/vi-format.md (section "Container"). Everything it writes is synthetic.
//
// Layout this writer chooses (the reader must not depend on these choices, only on the recorded offsets):
//   [0, 32)            header
//   [32, 32 + D)       data area: each section as u32 size + bytes
//   [infoOffset, ...)  info area: 32-byte header copy, zeros up to +44, u32 list offset at +44, then the block list,
//                      the section tables, then a synthetic name table (Pascal strings).
//
// Section names: the real base of a section's name offset is not recorded yet. This writer stores each name as a
// Pascal string at (list base + name offset); tests read it back with `listBaseNameResolver`. 0xFFFFFFFF means none.

export interface RsrcSectionSpec { id: number; name?: string; data: Uint8Array }
export interface RsrcBlockSpec { type: string; sections: RsrcSectionSpec[] }
export interface RsrcSpec { fileType: string; creator: string; version?: number; blocks: RsrcBlockSpec[] }

export const NO_NAME = 0xffffffff;
const MAGIC = [0x52, 0x53, 0x52, 0x43, 0x0d, 0x0a]; // "RSRC\r\n"

let macRomanEncodeTable: Map<string, number> | undefined;

/** Encodes text as Mac OS Roman. Throws on a character the encoding does not have. */
export function macRomanEncode(text: string): Uint8Array {
  if (!macRomanEncodeTable) {
    const dec = new TextDecoder('macintosh');
    macRomanEncodeTable = new Map();
    for (let b = 0; b < 256; b++) macRomanEncodeTable.set(dec.decode(Uint8Array.of(b)), b);
  }
  const out: number[] = [];
  for (const ch of text) {
    const b = macRomanEncodeTable.get(ch);
    if (b === undefined) throw new Error(`"${ch}" has no Mac OS Roman code.`);
    out.push(b);
  }
  return Uint8Array.from(out);
}

export function pascalString(text: string): Uint8Array {
  const body = macRomanEncode(text);
  if (body.length > 255) throw new Error('A Pascal string holds at most 255 bytes.');
  return Uint8Array.from([body.length, ...body]);
}

/** STR#-style list: u32 count, then one Pascal string per entry. */
export function strList(items: string[]): Uint8Array {
  const parts = items.map(pascalString);
  const out = new Uint8Array(4 + parts.reduce((n, p) => n + p.length, 0));
  new DataView(out.buffer).setUint32(0, items.length);
  let o = 4;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function fourCC(s: string, what: string): number[] {
  if (s.length !== 4) throw new Error(`${what} must be 4 characters, got "${s}".`);
  return [...s].map((c) => {
    const code = c.charCodeAt(0);
    if (code > 0x7f) throw new Error(`${what} must be ASCII.`);
    return code;
  });
}

export function makeRsrc(spec: RsrcSpec): Uint8Array {
  if (spec.blocks.length === 0) throw new Error('A resource file needs at least one block (the count is stored minus one).');
  for (const b of spec.blocks) {
    fourCC(b.type, 'Block type');
    if (b.sections.length === 0) throw new Error(`Block ${b.type} needs at least one section.`);
  }

  // Data area.
  const dataOffset = 32;
  const dataChunks: Uint8Array[] = [];
  const sectionDataRel = new Map<RsrcSectionSpec, number>();
  let dataSize = 0;
  for (const b of spec.blocks) {
    for (const s of b.sections) {
      sectionDataRel.set(s, dataSize);
      const chunk = new Uint8Array(4 + s.data.length);
      new DataView(chunk.buffer).setUint32(0, s.data.length);
      chunk.set(s.data, 4);
      dataChunks.push(chunk);
      dataSize += chunk.length;
    }
  }

  // Info area, relative to the list base.
  const listRel = 48; // list base = info offset + 48 (stored at info offset + 44)
  const listHeader = 4 + 12 * spec.blocks.length;
  const tableRel: number[] = [];
  let cursor = listHeader;
  for (const b of spec.blocks) {
    tableRel.push(cursor);
    cursor += 20 * b.sections.length;
  }
  const names: Uint8Array[] = [];
  const nameRel = new Map<RsrcSectionSpec, number>();
  for (const b of spec.blocks) {
    for (const s of b.sections) {
      if (s.name === undefined) continue;
      const p = pascalString(s.name);
      nameRel.set(s, cursor);
      names.push(p);
      cursor += p.length;
    }
  }
  const infoSize = listRel + cursor;
  const infoOffset = dataOffset + dataSize;
  const total = infoOffset + infoSize;

  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  const writeHeader = (at: number) => {
    out.set(MAGIC, at);
    v.setUint16(at + 6, spec.version ?? 3);
    out.set(fourCC(spec.fileType, 'File type'), at + 8);
    out.set(fourCC(spec.creator, 'Creator'), at + 12);
    v.setUint32(at + 16, infoOffset);
    v.setUint32(at + 20, infoSize);
    v.setUint32(at + 24, dataOffset);
    v.setUint32(at + 28, dataSize);
  };
  writeHeader(0);
  let o = dataOffset;
  for (const c of dataChunks) {
    out.set(c, o);
    o += c.length;
  }
  writeHeader(infoOffset);
  v.setUint32(infoOffset + 44, listRel);
  const listBase = infoOffset + listRel;
  v.setUint32(listBase, spec.blocks.length - 1);
  spec.blocks.forEach((b, i) => {
    const e = listBase + 4 + 12 * i;
    out.set(fourCC(b.type, 'Block type'), e);
    v.setUint32(e + 4, b.sections.length - 1);
    v.setUint32(e + 8, tableRel[i]);
    b.sections.forEach((s, j) => {
      const t = listBase + tableRel[i] + 20 * j;
      v.setInt32(t, s.id);
      v.setUint32(t + 4, nameRel.get(s) ?? NO_NAME);
      v.setUint32(t + 8, 0);
      v.setUint32(t + 12, sectionDataRel.get(s)!);
    });
  });
  for (const b of spec.blocks) {
    for (const s of b.sections) {
      const at = nameRel.get(s);
      if (at !== undefined) out.set(pascalString(s.name!), listBase + at);
    }
  }
  return out;
}

/** Where this writer puts block list fields, so corruption tests can patch them. */
export function rsrcLayout(bytes: Uint8Array): { infoOffset: number; listBase: number; dataOffset: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const infoOffset = v.getUint32(16);
  return { infoOffset, listBase: infoOffset + v.getUint32(infoOffset + 44), dataOffset: v.getUint32(24) };
}

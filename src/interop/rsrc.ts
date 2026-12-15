// The resource container reader. It reads only the container facts recorded in docs/interop/vi-format.md,
// section "Container": header, info area, block list, section tables and section data. It does not interpret what
// any block means; that is the job of the format profile (profile.ts), which is empty until licensed fixtures exist.
//
// LabVIEW is a trademark of National Instruments.
import { Bytes, Cursor, InteropError, decodeMacRoman } from './bytes';

export { InteropError } from './bytes';

export interface RsrcSection { id: number; name?: string; data: Uint8Array }
export interface RsrcBlock { type: string; sections: RsrcSection[] }
export interface RsrcFile { fileType: string; creator: string; version: number; blocks: RsrcBlock[] }

/** What a name resolver gets. Offsets are relative to the start of the info area. */
export interface NameContext { info: Bytes; listBase: number; nameOffset: number; file: Bytes; infoOffset: number }
export interface ReadRsrcOptions {
  /**
   * Resolves a section's name offset to text. The base the offset counts from is not recorded yet (pending licensed
   * fixtures), so by default names are left undefined.
   */
  resolveName?: (ctx: NameContext) => string | undefined;
}

const MAGIC = 'RSRC\r\n';
const HEADER_SIZE = 32;
const LIST_OFFSET_FIELD = 44;
const BLOCK_ENTRY = 12;
const SECTION_ENTRY = 20;
const NO_NAME = 0xffffffff;
/**
 * Final review I6: blocks may share one section table and sections one data offset, so a small damaged file could
 * name the same bytes millions of times. Sections are views (no copies), and the count and the bytes they name are
 * capped: real files name each byte of the data area once.
 */
export const MAX_SECTIONS = 100_000;
export const sectionBytesCap = (dataSize: number): number => Math.max(64 * 1024 * 1024, 8 * dataSize);

export function readRsrc(bytes: Uint8Array, opts: ReadRsrcOptions = {}): RsrcFile {
  if (bytes.length < MAGIC.length || String.fromCharCode(...bytes.subarray(0, MAGIC.length)) !== MAGIC) {
    throw new InteropError('Not a LabVIEW resource file');
  }
  const file = new Bytes(bytes);
  const version = file.u16(6);
  const fileType = file.fourCC(8);
  const creator = file.fourCC(12);
  const infoOffset = file.u32(16);
  const infoSize = file.u32(20);
  const dataOffset = file.u32(24);
  const dataSize = file.u32(28);
  if (infoOffset + infoSize > bytes.length || dataOffset + dataSize > bytes.length) {
    throw new InteropError(
      `The resource file is truncated or damaged: its header points past the end of the file (${bytes.length} bytes).`,
    );
  }

  const info = new Bytes(bytes.subarray(infoOffset, infoOffset + infoSize), 'resource file info area');
  const data = new Bytes(bytes.subarray(dataOffset, dataOffset + dataSize), 'resource file data area');

  info.need(0, HEADER_SIZE);
  for (let i = 0; i < HEADER_SIZE; i++) {
    if (info.u8[i] !== bytes[i]) throw new InteropError('The resource file is damaged: its info area does not start with a header copy.');
  }

  const listBase = info.u32(LIST_OFFSET_FIELD);
  const blockCount = info.u32(listBase) + 1;
  info.need(listBase + 4, BLOCK_ENTRY * blockCount);

  const blocks: RsrcBlock[] = [];
  let sectionTotal = 0;
  let byteTotal = 0;
  const byteCap = sectionBytesCap(dataSize);
  for (let b = 0; b < blockCount; b++) {
    const entry = listBase + 4 + BLOCK_ENTRY * b;
    const type = info.fourCC(entry);
    const sectionCount = info.u32(entry + 4) + 1;
    sectionTotal += sectionCount;
    if (sectionTotal > MAX_SECTIONS) throw new InteropError(`The resource file is damaged: it names more than ${MAX_SECTIONS} sections.`);
    const table = listBase + info.u32(entry + 8);
    info.need(table, SECTION_ENTRY * sectionCount);
    const sections: RsrcSection[] = [];
    for (let s = 0; s < sectionCount; s++) {
      const at = table + SECTION_ENTRY * s;
      const id = info.i32(at);
      const nameOffset = info.u32(at + 4);
      const dataRel = info.u32(at + 12);
      const size = data.u32(dataRel);
      byteTotal += size;
      if (byteTotal > byteCap) throw new InteropError('The resource file is damaged: its sections name more bytes than the file holds.');
      const section: RsrcSection = { id, data: data.sub(dataRel + 4, size) };
      if (nameOffset !== NO_NAME && opts.resolveName) {
        const name = opts.resolveName({ info, listBase, nameOffset, file, infoOffset });
        if (name !== undefined) section.name = name;
      }
      sections.push(section);
    }
    blocks.push({ type, sections });
  }
  return { fileType, creator, version, blocks };
}

/**
 * Reads the name as a Pascal string at (list base + name offset). This is the convention of our own synthetic writer
 * (test/fixtures/interop/make-rsrc.ts), not a recorded fact about real files.
 */
export const listBaseNameResolver = (ctx: NameContext): string => {
  const at = ctx.listBase + ctx.nameOffset;
  const len = ctx.info.u8At(at);
  return decodeMacRoman(ctx.info.slice(at + 1, len));
};

export function findBlock(f: RsrcFile, type: string): RsrcBlock | undefined {
  return f.blocks.find((b) => b.type === type);
}

/** The section with this id in the first block of this type, or the block's first section when id is omitted. */
export function sectionOf(f: RsrcFile, type: string, id?: number): RsrcSection | undefined {
  const b = findBlock(f, type);
  if (!b) return undefined;
  return id === undefined ? b.sections[0] : b.sections.find((s) => s.id === id);
}

/** STR#-style text: u32 count, then that many Pascal strings in Mac OS Roman. */
export function readStrList(data: Uint8Array): string[] {
  const c = new Cursor(data, 'text list');
  const count = c.u32();
  if (count > c.remaining) throw new InteropError(`The text list is truncated or damaged: it claims ${count} entries in ${c.remaining} bytes.`);
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(decodeMacRoman(c.bytes(c.u8())));
  return out;
}

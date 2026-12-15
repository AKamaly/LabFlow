// The format profile: every fact about what a container's blocks MEAN lives here as data or a hook, never inside the
// reader code. The container layout itself is recorded in docs/interop/vi-format.md and read by rsrc.ts.
//
// Status: the profile that ships is EMPTY. No file type codes, no block meanings, no heap class ids, no type
// descriptor codes and no protection flag location are filled in, because they come only from licensed fixtures
//, and those wait for a lawyer's read (docs/interop/LEGAL.md). Fill a profile from the notes, then call
// setActiveProfile, and the readers use it without code changes.
//
// LabVIEW is a trademark of National Instruments.
import type { DataType } from '../shared/types/datatype';
import type { Cursor } from './bytes';
import type { RsrcFile } from './rsrc';

export type ViKind = 'vi' | 'ctl' | 'llb' | 'other';
export type ProtectionStatus = 'protected' | 'unprotected' | 'unknown';

export interface ViIcon { w: 32; h: 32; rgba: Uint8Array }
export interface ViConnector { pattern: number; terminals: { index: number; dir: 'in' | 'out'; required: boolean }[] }

// ---- Heap -----------------------------------------------------------------

export interface HeapNode { classId: number; className?: string; attrs: Record<string, unknown>; children: HeapNode[] }

/** One record of the tag stream. The framing turns bytes into these; the reader does the nesting. */
export type HeapRecord =
  | { op: 'open'; classId: number }            // starts an object; later records belong to it until its close
  | { op: 'leaf'; classId: number }            // an object with no children and no attributes of its own
  | { op: 'close'; classId?: number }          // ends the innermost open object (checked against classId when given)
  | { op: 'attr'; tag: number; value: Uint8Array }  // an attribute of the innermost open object
  | { op: 'end' };                             // explicit end of stream

export interface HeapFraming {
  /** Reads one record at the cursor and advances it. Must consume at least one byte. */
  next(c: Cursor): HeapRecord;
}

export interface HeapAttrCodec { name: string; decode(value: Uint8Array): unknown }
export interface HeapClassCodec { name: string; attrs?: Record<number, HeapAttrCodec> }

/**
 * How a heap section is stored and what its class ids mean.
 * - compression 'zlib': the whole section is one zlib stream.
 * - compression 'zlib-sized': a u32 big-endian uncompressed size, then one zlib stream (the size is checked).
 */
export interface HeapCodecTable {
  id: string;
  compression: 'none' | 'zlib' | 'zlib-sized';
  framing: HeapFraming | null;
  classes: Record<number, HeapClassCodec>;
  /** Attribute codecs that apply to every class (a class's own attrs win). */
  commonAttrs?: Record<number, HeapAttrCodec>;
  /** A whole-section reader for layouts that are not a plain record stream. When set, readHeap uses it. */
  tree?: (section: Uint8Array, maxInflated: number) => HeapNode;
}

/** Ships empty: no framing, no class ids. readHeap refuses with a plain message until a table is filled in. */
export const EMPTY_HEAP_CODECS: HeapCodecTable = Object.freeze({ id: 'empty', compression: 'none', framing: null, classes: {} }) as HeapCodecTable;

// ---- Type descriptors -------------------------------------------------------

export interface RawTypeDesc { code: number; payload: Uint8Array }
export interface TypeDescContext {
  /** The decoded type of another descriptor in the same list, by index. A cycle reads as void with a warning. */
  ref(index: number): DataType;
  warn(message: string): void;
  cursor(payload: Uint8Array): Cursor;
}
export interface TypeDescCodec { name: string; decode(payload: Uint8Array, ctx: TypeDescContext): DataType }
export interface TypeDescFormat {
  block: string;
  sectionId?: number;
  /** Splits the section into raw descriptors, in index order. */
  split(data: Uint8Array): RawTypeDesc[];
  codes: Record<number, TypeDescCodec>;
}

// ---- Protection ---------------------------------------------------------------

export interface ProtectionVerdict { status: ProtectionStatus; flag?: string }
export type ProtectionDetector = (f: RsrcFile) => ProtectionVerdict;

/** A known protection flag: a bit in a byte of a section. None is recorded yet. */
export interface ProtectionFlag { name: string; block: string; sectionId?: number; offset: number; mask: number }

/**
 * The default detector rule: "unknown, treat as protected only if a known flag is set".
 * - Any listed flag set: protected.
 * - Every listed flag readable and clear: unprotected.
 * - Otherwise (no flags known, block missing, section too short): unknown, which is NOT treated as protected.
 * It only reads flags. It never tries to open, decrypt or bypass anything.
 */
export function knownFlagDetector(flags: readonly ProtectionFlag[]): ProtectionDetector {
  return (f) => {
    if (flags.length === 0) return { status: 'unknown' };
    let allReadable = true;
    for (const fl of flags) {
      const block = f.blocks.find((b) => b.type === fl.block);
      const section = block && (fl.sectionId === undefined ? block.sections[0] : block.sections.find((s) => s.id === fl.sectionId));
      if (!section || fl.offset < 0 || fl.offset >= section.data.length) {
        allReadable = false;
        continue;
      }
      if (section.data[fl.offset] & fl.mask) return { status: 'protected', flag: fl.name };
    }
    return { status: allReadable ? 'unprotected' : 'unknown' };
  };
}

// ---- The profile -------------------------------------------------------------

export interface InteropProfile {
  id: string;
  /** File type code (4 chars from the header) to kind. */
  fileKinds: Record<string, ViKind>;
  lvVersion?: (f: RsrcFile) => string | undefined;
  icon?: (f: RsrcFile) => ViIcon | undefined;
  connector?: (f: RsrcFile) => ViConnector | undefined;
  protection: ProtectionDetector;
  diagramRemoved?: (f: RsrcFile) => boolean;
  heap: HeapCodecTable;
  /** Block types that hold the panel and diagram heaps. */
  heapBlocks: { panel?: string; diagram?: string };
  typeDescriptors?: TypeDescFormat;
  llb?: (f: RsrcFile) => { name: string; bytes: Uint8Array }[];
  /** Section name reader for readRsrc (see rsrc.ts ReadRsrcOptions). */
  resolveName?: import('./rsrc').ReadRsrcOptions['resolveName'];
  /**
   * Lifts a whole VI into the decoded model the translator reads (src/interop/decoded.ts). Ships absent: it is
   * written from the format notes once licensed fixtures exist. Callers check protection before calling it.
   */
  decodeVi?: (f: RsrcFile, ctx: import('./decoded').DecodeContext) => import('./decoded').DecodedVi;
}

export const EMPTY_PROFILE: InteropProfile = Object.freeze({
  id: 'empty',
  fileKinds: {},
  protection: knownFlagDetector([]),
  heap: EMPTY_HEAP_CODECS,
  heapBlocks: {},
}) as InteropProfile;

let active: InteropProfile = EMPTY_PROFILE;

export function activeProfile(): InteropProfile {
  return active;
}

/** Installs a profile filled from the format notes. Pass EMPTY_PROFILE to go back. */
export function setActiveProfile(p: InteropProfile): void {
  active = p;
}

export const PENDING_NOTE = 'its layout is pending licensed fixtures (see docs/interop/vi-format.md)';

// What a resource file is and whether its diagram may be read: viInfo, the heap entry points that enforce
// the protection rule, and library member listing. Every block meaning comes from the format profile (format.ts),
// which ships empty until licensed fixtures exist.
//
// Protection rule: a VI whose protection flag is set is never decoded. Its diagram heap is not read at all, and the
// caller gets PROTECTED_MESSAGE. Detection only reads a flag; nothing here opens, decrypts or bypasses protection.
//
// LabVIEW is a trademark of National Instruments.
import { InteropError } from './bytes';
import { PENDING_NOTE, activeProfile, type HeapNode, type InteropProfile, type ProtectionStatus, type ViConnector, type ViIcon, type ViKind } from './format';
import { readHeap, type ReadHeapOptions } from './heap';
import { sectionOf, type RsrcFile } from './rsrc';

export const PROTECTED_MESSAGE = 'This VI is password protected. Import it as a bridge-only stub, or ask its owner for an unprotected copy.';
export const DIAGRAM_REMOVED_MESSAGE = 'This VI was saved without its diagram, so there is no code to translate. Import it as a bridge-only stub.';

export interface ViInfo {
  kind: ViKind;
  lvVersion: string;
  /** True only when a known protection flag is set. */
  protected: boolean;
  /** 'unknown' while no flag location is recorded; unknown is not treated as protected. */
  protection: ProtectionStatus;
  diagramRemoved: boolean;
  icon?: ViIcon;
  connector?: ViConnector;
}

export function viInfo(f: RsrcFile, profile: InteropProfile = activeProfile()): ViInfo {
  const verdict = profile.protection(f);
  const info: ViInfo = {
    kind: profile.fileKinds[f.fileType] ?? 'other',
    lvVersion: profile.lvVersion?.(f) ?? 'unknown',
    protected: verdict.status === 'protected',
    protection: verdict.status,
    diagramRemoved: profile.diagramRemoved?.(f) ?? false,
  };
  const icon = profile.icon?.(f);
  if (icon) info.icon = icon;
  const connector = profile.connector?.(f);
  if (connector) info.connector = connector;
  return info;
}

function heapOf(f: RsrcFile, which: 'panel' | 'diagram', profile: InteropProfile, opts: Omit<ReadHeapOptions, 'codecs'>): HeapNode {
  const block = profile.heapBlocks[which];
  if (!block) throw new InteropError(`Reading the ${which} is not available yet: ${PENDING_NOTE}.`);
  const section = sectionOf(f, block);
  if (!section) throw new InteropError(`The file has no ${which} heap block (${block}).`);
  return readHeap(section.data, { ...opts, codecs: profile.heap });
}

/** The diagram heap. Refuses protected VIs and VIs saved without a diagram before touching the heap. */
export function readDiagramHeap(f: RsrcFile, profile: InteropProfile = activeProfile(), opts: Omit<ReadHeapOptions, 'codecs'> = {}): HeapNode {
  const info = viInfo(f, profile);
  if (info.protected) throw new InteropError(PROTECTED_MESSAGE);
  if (info.diagramRemoved) throw new InteropError(DIAGRAM_REMOVED_MESSAGE);
  return heapOf(f, 'diagram', profile, opts);
}

/** The panel heap. */
export function readPanelHeap(f: RsrcFile, profile: InteropProfile = activeProfile(), opts: Omit<ReadHeapOptions, 'codecs'> = {}): HeapNode {
  return heapOf(f, 'panel', profile, opts);
}

/** The members of a library file, each as the bytes of its own resource file. */
export function readLlb(f: RsrcFile, profile: InteropProfile = activeProfile()): { name: string; bytes: Uint8Array }[] {
  if (!profile.llb) throw new InteropError(`Reading a VI library (.llb) is not available yet: ${PENDING_NOTE}.`);
  return profile.llb(f);
}

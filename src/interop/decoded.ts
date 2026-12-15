// The decoded intermediate model of a VI: what the reader hands to the translator and the importer.
// It is LabFlow's own vocabulary for what a VI contains (panel objects, diagram nodes, wires, structures), written
// from the plan, not from the file format. Turning a resource file into this model is a profile hook
// (InteropProfile.decodeVi) that ships empty until licensed fixtures exist (docs/interop/LEGAL.md). Tests build these
// models by hand.
//
// Conventions (fixed; the profile must produce them):
// - Function and subVI terminals carry `dir` and `index`, where index is the ordinal within that direction in the
//   documented terminal order. Growable functions (Build Array and the like) number their growable inputs last.
// - Wire ends name a port on a node: function and subVI terminals are `in:<index>` / `out:<index>`; panel terminals
//   and constants are `value`; a structure's outer side is `count`, `select`, `tunnel:<id>` or `shift:<id>`.
// - Inside a frame, the frame border is the node `@frame`, with ports `tunnel:<id>`, `shift:<id>`, `i` and `stop`.
// - Case selector values are plain text (no quotes), ranges as `2..5`.
//
// LabVIEW is a trademark of National Instruments.
import type { DataType } from '../shared/types/datatype';
import { InteropError } from './bytes';
import { PENDING_NOTE, activeProfile, type InteropProfile, type ProtectionStatus } from './format';
import { readRsrc } from './rsrc';
import { DIAGRAM_REMOVED_MESSAGE, PROTECTED_MESSAGE, viInfo, type ViInfo } from './vi';

/** The border node inside every decoded frame. */
export const DECODED_FRAME = '@frame';

export interface DecodedTerm {
  dir: 'in' | 'out'; index: number; name?: string; type?: DataType;
  /** SubVI calls read from real files: the connector slot this terminal sits on (see lvlink.ts). */
  slot?: number;
}

interface DecodedBase { id: string; x?: number; y?: number; w?: number; h?: number; label?: string }

export interface DecodedTerminal extends DecodedBase { kind: 'terminal'; object: string }
export interface DecodedConstant extends DecodedBase { kind: 'constant'; type: DataType; value: unknown }
/** A primitive, or a call into a library VI that LabFlow maps by name. */
export interface DecodedFunction extends DecodedBase {
  kind: 'function'; name: string; primId?: number; viLibPath?: string; terms: DecodedTerm[];
}
/** A call to another VI. `name` is the file name, qualified as `Owner.lvlib:Name.vi` when it lives in a library or class. */
export interface DecodedSubVi extends DecodedBase {
  kind: 'subvi'; name: string; viLibPath?: string; terms: DecodedTerm[]; dynamicDispatch?: boolean;
  /** The callee's path relative to the calling file, as linked in the file (lvlink.ts linkPaths): '' goes up one level. */
  linkPath?: string[];
}
export type DecodedTunnelMode = 'value' | 'index' | 'last' | 'concat' | 'conditional';
export interface DecodedTunnel { id: string; dir: 'in' | 'out'; mode?: DecodedTunnelMode; useDefault?: boolean; type?: DataType }
export interface DecodedFrame {
  selector?: string[]; isDefault?: boolean; events?: string[]; diagram: DecodedDiagram;
  /** Disable structures: the frame that runs (the active frame when the file was saved). */
  enabled?: boolean;
}
export interface DecodedStructure extends DecodedBase {
  kind: 'structure'; structure: 'for' | 'while' | 'case' | 'sequence' | 'event' | 'disable';
  frames: DecodedFrame[]; tunnels: DecodedTunnel[]; shifts?: { id: string; type?: DataType }[];
  /** While loops: 'true' stops when the condition is true (the default), 'false' continues while it is true. */
  stopWhen?: 'true' | 'false';
  /** For loops: a conditional terminal inside ends the loop early (its sense in stopWhen). */
  stopTerminal?: boolean;
}
export type DecodedNode = DecodedTerminal | DecodedConstant | DecodedFunction | DecodedSubVi | DecodedStructure;

export interface DecodedWire { from: { node: string; port: string }; to: { node: string; port: string } }
export interface DecodedDiagram { nodes: DecodedNode[]; wires: DecodedWire[]; comments?: { x: number; y: number; text: string }[] }

/**
 * A panel object. `style` is LabFlow's own word for the look: numeric, slider, knob, dial, gauge, meter, tank,
 * thermometer, switch, button, led, string, string-multiline, path, resource, ring, enum, listbox, table, array,
 * cluster, chart, graph, xygraph, error, picture, decoration.
 */
export interface DecodedPanelObject {
  id: string; role: 'control' | 'indicator'; style: string; label: string; showLabel?: boolean;
  x: number; y: number; w?: number; h?: number; type: DataType; value?: unknown;
  /** Ring and enum item names. */
  items?: string[];
  /** The typedef (.ctl file name) this object is an instance of. */
  typedef?: string;
  min?: number; max?: number;
}

export interface DecodedVi {
  /** The file name, such as `Read Voltage.vi`. */
  name: string;
  description?: string;
  panel: { width?: number; height?: number; objects: DecodedPanelObject[] };
  diagram: DecodedDiagram;
  /** Connector pane terminals. `index` orders them within a direction. */
  connector: { object: string; dir: 'in' | 'out'; index: number; required?: boolean }[];
  warnings?: string[];
  /** Class files the VI links to (lvlink.ts classLinks): lower case file name to path components, '' going up. */
  classLinks?: Record<string, string[]>;
}

export interface DecodeContext {
  info: ViInfo; warnings: string[];
  /** The data type of a LabVIEW class by its qualified name, when the caller can read class files (lvclassdata.ts). */
  classType?: (names: string[]) => DataType | undefined;
}

export const UNKNOWN_PROTECTION_MESSAGE =
  'LabFlow cannot tell whether this VI is password protected, so it does not read it. Import it as a bridge-only stub.';

/** Throws unless protection is known to be off (final review I7: unknown counts as protected). */
export function refuseUnlessUnprotected(status: ProtectionStatus): void {
  if (status === 'protected') throw new InteropError(PROTECTED_MESSAGE);
  if (status !== 'unprotected') throw new InteropError(UNKNOWN_PROTECTION_MESSAGE);
}

/** A VI's protection from its bytes, by the profile. Throws for a file that is not a resource file. */
export function protectionOf(bytes: Uint8Array, profile: InteropProfile = activeProfile()): ProtectionStatus {
  const f = readRsrc(bytes, profile.resolveName ? { resolveName: profile.resolveName } : {});
  return viInfo(f, profile).protection;
}

/**
 * Bytes of a .vi or .ctl to the decoded model. Refuses non-resource files, protected VIs and VIs saved without a
 * diagram before anything else is read, then hands the file to the profile's decoder.
 */
export function decodeViFile(bytes: Uint8Array, opts: { profile?: InteropProfile; warnings?: string[]; classType?: DecodeContext['classType'] } = {}): DecodedVi {
  const profile = opts.profile ?? activeProfile();
  const f = readRsrc(bytes, profile.resolveName ? { resolveName: profile.resolveName } : {});
  const info = viInfo(f, profile);
  if (!profile.decodeVi) throw new InteropError(`Translating a VI is not available yet: ${PENDING_NOTE}.`);
  // Final review I7: decoding needs a proven 'unprotected'; 'unknown' is treated as protected.
  refuseUnlessUnprotected(info.protection);
  if (info.diagramRemoved) throw new InteropError(DIAGRAM_REMOVED_MESSAGE);
  const warnings = opts.warnings ?? [];
  return profile.decodeVi(f, opts.classType ? { info, warnings, classType: opts.classType } : { info, warnings });
}

/** Calls `visit` for every node of a decoded diagram, frames included. */
export function walkDecoded(d: DecodedDiagram, visit: (n: DecodedNode) => void): void {
  for (const n of d.nodes) {
    visit(n);
    if (n.kind === 'structure') for (const f of n.frames) walkDecoded(f.diagram, visit);
  }
}

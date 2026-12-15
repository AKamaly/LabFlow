// Compiled programs (ExecProgram) to JSON and back. The ExecGraph holds NodeDefs (functions), Maps, typed
// arrays and Case matcher closures, so: NodeDefs are stored by kind and looked up in the catalog at load,
// panel items by id, subprogram paths relative to the library, and Case matchers as their match lists
// (rebuilt at load). Everything else goes through codec.ts; any other function refuses the pack.
import { caseMatchers } from '../case-match';
import type { Diagram, DiagramNode, PanelItem, ProgramDoc } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import type { ExecFrame, ExecNode, ExecProgram, ExecStruct } from '../exec';
import type { NodeRegistry } from '../registry';
import { decodeValue, encodeValue } from './codec';
import { PackLibError } from './errors';

interface MatchSpec { sel: DataType; frames: string[][]; ignoreCase?: boolean }

const EMPTY: Diagram = { nodes: [], wires: [], notes: [] };

export interface EncodeContext {
  /** Path inside the library for an absolute program path. */
  relOf(abs: string): string;
  includeSource: boolean;
  /** Collects the catalog kinds the program uses. */
  kinds: Set<string>;
}

export function encodeProgram(prog: ExecProgram, cx: EncodeContext): unknown {
  const rel = cx.relOf(prog.path);
  const doc: ProgramDoc = cx.includeSource ? prog.doc : { ...prog.doc, diagram: EMPTY };
  return { path: rel, doc: encodeValue(doc, rel), top: encodeFrame(prog.top, prog.doc.diagram, rel, cx) };
}

function encodeFrame(f: ExecFrame, d: Diagram | undefined, rel: string, cx: EncodeContext): unknown {
  const { nodes, ...rest } = f;
  const where = `A node in ${rel}`;
  return { ...(encodeValue(rest, where) as object), nodes: nodes.map((n) => encodeNode(n, d?.nodes.find((x) => x.id === n.id), rel, cx)) };
}

function encodeNode(n: ExecNode, dn: DiagramNode | undefined, rel: string, cx: EncodeContext): unknown {
  if (n.kind.startsWith('obj.')) throw new PackLibError(`Packed libraries cannot hold class nodes yet (${n.title} in ${rel}).`);
  const { def, item, subPath, struct, invoke, ...rest } = n;
  const where = `${n.title} (${n.id}) in ${rel}`;
  if (invoke) throw new PackLibError(`${where} cannot be packed.`);
  if (def) cx.kinds.add(n.kind);
  const out = encodeValue(rest, where) as Record<string, unknown>;
  if (item) out.itemId = item.id;
  if (subPath) out.subRel = cx.relOf(subPath);
  if (struct) out.struct = encodeStruct(n, struct, dn, rel, cx);
  return out;
}

function encodeStruct(n: ExecNode, s: ExecStruct, dn: DiagramNode | undefined, rel: string, cx: EncodeContext): unknown {
  const { frames, matchers, ...rest } = s;
  const out = encodeValue(rest, `${n.title} (${n.id}) in ${rel}`) as Record<string, unknown>;
  out.frames = frames.map((f, k) => encodeFrame(f, dn?.frames?.[k]?.diagram, rel, cx));
  if (n.role === 'case') {
    if (!dn?.frames) throw new PackLibError(`${n.title} (${n.id}) in ${rel} cannot be packed: its frames were not found.`);
    const spec: MatchSpec = { sel: n.inputs[s.selectIn].type, frames: dn.frames.map((f) => [...(f.match ?? [])]),
      ...((n.config as { ignoreCase?: boolean }).ignoreCase ? { ignoreCase: true } : {}) };
    out.matchSpec = spec;
  }
  return out;
}

// ---- Load ---------------------------------------------------------------------------------

export interface DecodeContext {
  /** Absolute path for a path inside the library. */
  absOf(rel: string): string;
  /** The folder relative file paths of these programs resolve against. */
  dir: string;
  reg: NodeRegistry;
}

export function decodeProgram(raw: unknown, cx: DecodeContext): ExecProgram {
  const r = raw as { path: string; doc: unknown; top: unknown };
  const doc = decodeValue(r.doc) as ProgramDoc;
  const items = new Map<string, PanelItem>(doc.panel.items.map((i) => [i.id, i]));
  const prog: ExecProgram = { path: cx.absOf(r.path), dir: cx.dir, doc, items, top: undefined as unknown as ExecFrame };
  prog.top = decodeFrame(r.top, prog, cx);
  return prog;
}

function decodeFrame(raw: unknown, prog: ExecProgram, cx: DecodeContext): ExecFrame {
  const { nodes, ...rest } = raw as { nodes: unknown[] };
  const f = decodeValue(rest) as Omit<ExecFrame, 'nodes'>;
  return { ...f, nodes: nodes.map((n) => decodeNode(n, prog, cx)) } as ExecFrame;
}

function decodeNode(raw: unknown, prog: ExecProgram, cx: DecodeContext): ExecNode {
  const { itemId, subRel, struct, ...rest } = raw as { itemId?: string; subRel?: string; struct?: unknown };
  const n = decodeValue(rest) as ExecNode;
  if (n.role === 'prim') {
    const def = cx.reg.get(n.kind);
    if (!def) throw new PackLibError(`This packed library needs the node ${n.kind}, which this LabFlow does not have.`);
    n.def = def;
  }
  if (itemId !== undefined) n.item = prog.items.get(itemId);
  if (subRel !== undefined) n.subPath = cx.absOf(subRel);
  if (struct) n.struct = decodeStruct(struct, prog, cx);
  return n;
}

function decodeStruct(raw: unknown, prog: ExecProgram, cx: DecodeContext): ExecStruct {
  const { frames, matchSpec, ...rest } = raw as { frames: unknown[]; matchSpec?: unknown };
  const s = decodeValue(rest) as ExecStruct;
  s.frames = frames.map((f) => decodeFrame(f, prog, cx));
  s.matchers = matchSpec ? buildMatchers(decodeValue(matchSpec) as MatchSpec) : s.frames.map(() => () => false);
  return s;
}

/** Case matchers from the frames' match lists: the compiler's own (case-match.ts), checked when the library was built. */
export function buildMatchers(spec: MatchSpec): ((v: unknown) => boolean)[] {
  const r = caseMatchers(spec.sel, spec.frames.map((match, i) => ({ id: `f${i}`, match })), { ignoreCase: !!spec.ignoreCase });
  return r.ok ? r.matchers : spec.frames.map(() => () => false);
}

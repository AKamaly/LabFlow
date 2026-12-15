// I1: a Quick Add or palette pick becomes EditOps. A node is an addNode; with a port selected it also gets one
// connect from autoWire, so the pick lands in one apply call (one undo step). A control is an addPanelItem whose
// terminal sits where the user was pointing on the diagram.
import type { PortDef, ResolvedPort } from '../../engine/registry';
import { applyOp, resolveFrame } from '../../shared/model/apply';
import type { DiagramNode, EditOp, FramePath, ProgramDoc } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { accepts, type TypeMap } from '../diagram/infer';
import { freshId } from '../diagram/model';
import { GRID } from '../panel/defaults';
import { addPanelItemOp, snap } from '../panel/ops';
import type { NodePorts } from '../store/catalog';
import { autoWire, type SelectedPort } from './autowire';
import { parseConstEntryId, parseControlEntryId, parseStructureEntryId } from './catalog';
import { newConst, newStructure } from '../diagram/create';
import { isStructure } from '../diagram/model';
import { newExtraStructure } from '../diagram/structure-extras';
import { reparentOps } from '../diagram/reparent';
import type { CatalogEntry } from './search';

export interface PortSelection extends SelectedPort { frame: FramePath }

export interface InsertContext {
  doc: ProgramDoc;
  /** Where on the diagram: the frame under the pointer and the point in that frame (already snapped). */
  frame: FramePath;
  at: { x: number; y: number };
  ports(kind: string, config: Record<string, unknown>): NodePorts | null;
  selected?: PortSelection | null;
  newId?: () => string;
}

export interface InsertResult { ops: EditOp[]; label: string; node?: { frame: FramePath; id: string } }

/** Port definitions as ResolvedPorts for autoWire. A generic port takes the selected port's type when it accepts it. */
function resolved(ports: PortDef[], against: DataType | undefined): ResolvedPort[] {
  const never: DataType = { k: 'void' };
  return ports.map((p) => {
    const isData = 'k' in p.type;
    const type = isData ? (p.type as DataType) : against && accepts(p.type, against) ? against : never;
    return { id: p.id, label: p.label, type, optional: !!p.optional, default: p.default };
  });
}

function wireTo(doc: ProgramDoc, frame: FramePath, id: string, inputs: ResolvedPort[], outputs: ResolvedPort[],
  sel: PortSelection | null | undefined, extraWires: string[] = []): EditOp[] {
  if (!sel || sel.frame !== frame) return [];
  const taken = [...resolveFrame(doc.diagram, frame).wires.map((w) => w.id), ...extraWires];
  const wire = autoWire(id, inputs, outputs, sel, freshId('w', taken));
  return wire ? [{ op: 'connect', frame, wire }] : [];
}

/** The panel spot for a control added from the diagram: the left column, below everything else. */
function nextPanelSpot(doc: ProgramDoc): { x: number; y: number } {
  return { x: GRID * 4, y: snap(doc.panel.items.reduce((y, p) => Math.max(y, p.y + p.h + GRID * 2), GRID * 3)) };
}

export function insertEntryOps(entry: CatalogEntry, ctx: InsertContext): InsertResult {
  const { doc, frame, at, selected } = ctx;
  const x = snap(at.x);
  const y = snap(at.y);
  if (entry.kind === 'control') {
    const parsed = parseControlEntryId(entry.id);
    if (!parsed) throw new Error(`Unknown control "${entry.id}".`);
    const op = addPanelItemOp(doc, parsed.kind, parsed.role, nextPanelSpot(doc), ctx.newId, parsed.variant);
    if (op.op !== 'addPanelItem') throw new Error('Expected an addPanelItem op.');
    // The terminal goes under the pointer, in the frame under the pointer (inside a loop, it is read every iteration).
    let terminal: DiagramNode = { ...op.terminal, x, y };
    // Next to the node it connects to: a control to its left (one row per wired input), an indicator to its right.
    const here = resolveFrame(doc.diagram, frame);
    const near = selected && selected.frame === frame ? here.nodes.find((n) => n.id === selected.node) : undefined;
    if (near && parsed.kind !== 'label') {
      const fed = here.wires.filter((w) => w.to.node === near.id).length;
      terminal = parsed.role === 'control'
        ? { ...terminal, x: snap(near.x - 160), y: snap(near.y + fed * 48) }
        : { ...terminal, x: snap(near.x + (near.w ?? 120) + 80), y: snap(near.y) };
    }
    const out: EditOp[] = [{ ...op, terminal }];
    let work = applyOp(doc, out[0]);
    let termId = terminal.id;
    if (frame !== '') {
      const r = reparentOps(work, '', [{ id: terminal.id, x: terminal.x, y: terminal.y }], frame);
      if (r) {
        for (const o of r.ops) work = applyOp(work, o);
        out.push(...r.ops);
        termId = r.ids.get(terminal.id) ?? termId;
      }
    }
    const termFrame = resolveFrame(work.diagram, frame).nodes.some((n) => n.id === termId) ? frame : '';
    if (parsed.kind !== 'label') {
      const port: ResolvedPort = { id: 'value', label: op.item.label, type: op.item.type, optional: false };
      out.push(...wireTo(work, termFrame, termId, parsed.role === 'indicator' ? [port] : [], parsed.role === 'control' ? [port] : [], selected));
    }
    return { ops: out, label: `Add ${entry.title}`, node: { frame: termFrame, id: termId } };
  }
  const taken = resolveFrame(doc.diagram, frame).nodes.map((n) => n.id);
  const id = freshId('n', taken);
  if (entry.kind === 'sub') {
    const path = entry.id.replace(/^sub:/, '');
    return { ops: [{ op: 'addNode', frame, node: { id, kind: 'sub', x, y, config: { path } } }], label: `Add ${entry.title}`, node: { frame, id } };
  }
  const structure = parseStructureEntryId(entry.id);
  if (structure) {
    const node = isStructure(structure) ? newStructure(structure, id, x, y) : newExtraStructure(structure, id, x, y);
    return { ops: [{ op: 'addNode', frame, node }], label: `Add ${entry.title}`, node: { frame, id } };
  }
  const constType = parseConstEntryId(entry.id);
  if (constType) {
    const node = newConst(id, x, y, constType);
    const port: ResolvedPort = { id: 'value', label: entry.title, type: constType, optional: false };
    return { ops: [{ op: 'addNode', frame, node }, ...wireTo(doc, frame, id, [], [port], selected)], label: `Add ${entry.title}`, node: { frame, id } };
  }
  const node: DiagramNode = { id, kind: entry.id, x, y, config: {} };
  const ports = ctx.ports(entry.id, {});
  const ops: EditOp[] = [{ op: 'addNode', frame, node }];
  if (ports) ops.push(...wireTo(doc, frame, id, resolved(ports.inputs, selected?.type), resolved(ports.outputs, selected?.type), selected));
  return { ops, label: `Add ${entry.title}`, node: { frame, id } };
}

/** Which side of the selected node a pick connects to: a control feeds an input; anything else reads an output. */
export function preferredSide(entry: CatalogEntry): 'in' | 'out' {
  if (parseConstEntryId(entry.id)) return 'in';   // a constant feeds the selected node, like a control
  return entry.kind === 'control' && parseControlEntryId(entry.id)?.role === 'control' ? 'in' : 'out';
}

/**
 * The port Quick Add connects to, with exactly one node selected. `out`: its first output with a known type.
 * `in`: its first unwired input with a fixed type, required inputs first. Each side falls back to the other.
 */
export function selectedPortOf(doc: ProgramDoc, sel: { frame: FramePath; id: string } | null, types: TypeMap,
  ports: (kind: string, config: Record<string, unknown>) => NodePorts | null, prefer: 'in' | 'out' = 'out'): PortSelection | null {
  if (!sel) return null;
  let d;
  try {
    d = resolveFrame(doc.diagram, sel.frame);
  } catch {
    return null;
  }
  const n = d.nodes.find((x) => x.id === sel.id);
  if (!n) return null;
  const firstOut = (): PortSelection | null => {
    for (const [key, type] of types.get(sel.frame)?.outs ?? []) {
      const dot = key.indexOf('.');
      if (key.slice(0, dot) === n.id) return { frame: sel.frame, node: n.id, port: key.slice(dot + 1), dir: 'out', type };
    }
    return null;
  };
  let inputs: { id: string; type: DataType; optional: boolean }[] = [];
  if (n.kind === 'terminal') {
    const item = doc.panel.items.find((i) => i.id === n.config['item']);
    if (item?.role === 'indicator' && item.kind !== 'label') inputs = [{ id: 'value', type: item.type, optional: false }];
  } else {
    // A generic input that takes a number is offered as a number (the usual control).
    const F64: DataType = { k: 'f64' };
    inputs = (ports(n.kind, n.config)?.inputs ?? []).filter((p) => 'k' in p.type || accepts(p.type, F64))
      .map((p) => ({ id: p.id, type: 'k' in p.type ? (p.type as DataType) : F64, optional: !!p.optional || p.default !== undefined }));
  }
  const wired = new Set(d.wires.filter((w) => w.to.node === n.id).map((w) => w.to.port));
  const freeIn = (): PortSelection | null => {
    const free = inputs.filter((p) => !wired.has(p.id));
    const p = free.find((x) => !x.optional) ?? free[0];
    return p ? { frame: sel.frame, node: n.id, port: p.id, dir: 'in', type: p.type } : null;
  };
  return prefer === 'in' ? freeIn() ?? firstOut() : firstOut() ?? freeIn();
}

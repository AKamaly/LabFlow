// Right-click on a port: Create Constant, Create Control, Create Indicator. Each makes an item of the port's type
// next to the port and wires it, in the port's own frame, as one undo step.
import { applyOp, resolveFrame } from '../../shared/model/apply';
import type { ControlKind, EditOp, FramePath, PanelItem, PortRef, ProgramDoc } from '../../shared/model/types';
import { defaultValue, isNumericScalar, type DataType } from '../../shared/types/datatype';
import { addPanelItemOp, snap } from '../panel/ops';
import { GRID } from '../panel/defaults';
import { newConst } from './create';
import { freshId } from './model';
import { reparentOps } from './reparent';

export type CreateWhat = 'constant' | 'control' | 'indicator';

/** A port as the menu sees it: where its wire would live, which end of that wire it is, and its type. */
export interface PortSpot {
  /** The frame the new item and its wire go in. */
  frame: FramePath;
  /** The port as a wire end in that frame (`@out`/`@in` for a structure's inner border). */
  ref: PortRef;
  /** 'in': the port takes a wire (constant or control feeds it). 'out': it gives one (indicator reads it). */
  dir: 'in' | 'out';
  /** null when the type is not known yet (an unwired generic port): nothing can be created. */
  type: DataType | null;
  /** The port's name, used to label a new control or indicator. */
  label: string;
  /** Where the port is, in frame coordinates, to put the new item beside it. */
  at: { x: number; y: number };
  /** A loop's stop terminal: its control is a Stop button, as in LabVIEW. */
  stop?: boolean;
}

/** The panel item kind that shows a value of type `t`, or null when no control fits. */
export function controlKindFor(t: DataType, role: 'control' | 'indicator', stop = false): ControlKind | null {
  if (t.k === 'bool') return role === 'indicator' ? 'led' : stop ? 'button' : 'toggle';
  if (isNumericScalar(t) && t.k !== 'enum') return 'numeric';
  switch (t.k) {
    case 'string': return 'text';
    case 'path': return 'path';
    case 'enum': return 'enum';
    case 'error': return 'errorBox';
    case 'record': return 'record';
    case 'image': return 'image';
    case 'array':
      if (t.of.k === 'array' && t.of.of.k === 'string') return 'table';
      return t.of.k === 'array' || t.of.k === 'record' || isNumericScalar(t.of) || t.of.k === 'string' || t.of.k === 'bool' ? 'array' : null;
    default: return null;
  }
}

/** True when a constant of type `t` can be placed and edited. */
export function constantFits(t: DataType): boolean {
  return !['void', 'session', 'image', 'waveform'].includes(t.k);
}

export function canCreate(spot: PortSpot, what: CreateWhat): boolean {
  if (!spot.type) return false;
  if (what === 'indicator') return spot.dir === 'out' && !!controlKindFor(spot.type, 'indicator');
  if (spot.dir !== 'in') return false;
  return what === 'constant' ? constantFits(spot.type) : !!controlKindFor(spot.type, 'control', spot.stop);
}

function uniqueLabel(base: string, doc: ProgramDoc): string {
  const taken = new Set(doc.panel.items.map((p) => p.label));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

function capitalised(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** The panel spot for a control made from the diagram: the left column, below everything else. */
function panelSpot(doc: ProgramDoc, role: 'control' | 'indicator'): { x: number; y: number } {
  const x = role === 'control' ? GRID * 4 : GRID * 40;
  return { x, y: snap(doc.panel.items.reduce((y, p) => Math.max(y, p.y + p.h + GRID * 2), GRID * 3)) };
}

/**
 * The ops for one Create item. Returns null when it does not fit the port. `newId` makes panel item ids (tests pass
 * a counter).
 */
export function createForPortOps(doc: ProgramDoc, spot: PortSpot, what: CreateWhat,
  newId?: () => string): { ops: EditOp[]; label: string; node: { frame: FramePath; id: string } } | null {
  if (!canCreate(spot, what) || !spot.type) return null;
  const type = spot.type;
  // Inside a structure, keep clear of its left border and header (frame coordinates start at the border).
  const min = spot.frame ? 16 : 0;
  const x = Math.max(min, snap(spot.dir === 'in' ? spot.at.x - (what === 'constant' ? 96 : 120) : spot.at.x + 64));
  const y = Math.max(spot.frame ? 48 : 0, snap(spot.at.y - 12));
  const ops: EditOp[] = [];
  let work = doc;
  const emit = (op: EditOp) => {
    work = applyOp(work, op);
    ops.push(op);
  };
  const wire = (id: string): EditOp => {
    const wires = resolveFrame(work.diagram, spot.frame).wires.map((w) => w.id);
    const end = { node: id, port: 'value' };
    return { op: 'connect', frame: spot.frame, wire: { id: freshId('w', wires), from: spot.dir === 'in' ? end : spot.ref, to: spot.dir === 'in' ? spot.ref : end } };
  };

  if (what === 'constant') {
    const id = freshId('n', resolveFrame(doc.diagram, spot.frame).nodes.map((n) => n.id));
    emit({ op: 'addNode', frame: spot.frame, node: newConst(id, x, y, structuredClone(type)) });
    emit(wire(id));
    return { ops, label: 'Create constant', node: { frame: spot.frame, id } };
  }

  const role = what === 'control' ? 'control' : 'indicator';
  const kind = controlKindFor(type, role, spot.stop)!;
  const add = addPanelItemOp(doc, kind, role, panelSpot(doc, role), newId);
  if (add.op !== 'addPanelItem') return null;
  const item: PanelItem = { ...add.item, label: uniqueLabel(capitalised(spot.label) || add.item.label, doc) };
  // The item takes the port's exact type (an integer, a list of text, a record), not the kind's default.
  if (kind !== 'button' && kind !== 'toggle' && kind !== 'led') {
    item.type = structuredClone(type);
    item.value = defaultValue(type);
    if (type.k === 'enum') item.props = { ...item.props, items: [...type.items] };
  }
  emit({ op: 'addPanelItem', item, terminal: { ...add.terminal, x, y } });
  let termId = add.terminal.id;
  if (spot.frame !== '') {
    // Terminals start in the top diagram; this one belongs beside the port, inside its structure.
    const r = reparentOps(work, '', [{ id: termId, x, y }], spot.frame);
    if (!r) return null;
    for (const op of r.ops) emit(op);
    termId = r.ids.get(termId) ?? termId;
  }
  emit(wire(termId));
  return { ops, label: what === 'control' ? 'Create control' : 'Create indicator', node: { frame: spot.frame, id: termId } };
}

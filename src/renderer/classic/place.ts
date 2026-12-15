// A pick from a Classic palette opened at the cursor becomes ops that place the item at the click point:
// a node, structure or constant in the frame under the click (diagram), or a control at the click (panel).
import { resolveFrame } from '../../shared/model/apply';
import type { EditOp, FramePath, ProgramDoc } from '../../shared/model/types';
import { newConst, newStructure } from '../diagram/create';
import { freshId } from '../diagram/model';
import { insertEntryOps, type InsertResult } from '../palette/insert';
import { addCompositeItemOp, addPanelItemOp, snap } from '../panel/ops';
import type { NodePorts } from '../store/catalog';
import type { PaletteItem } from './palette-order';

const snap8 = (v: number) => Math.round(v / 8) * 8;

/** A diagram pick at (x, y) in `frame`'s coordinates. */
export function diagramPlaceOps(item: PaletteItem, ctx: {
  doc: ProgramDoc; frame: FramePath; at: { x: number; y: number };
  ports(kind: string, config: Record<string, unknown>): NodePorts | null;
}): InsertResult {
  const x = snap8(ctx.at.x);
  const y = snap8(ctx.at.y);
  if (item.t === 'entry') return insertEntryOps(item.entry, { doc: ctx.doc, frame: ctx.frame, at: { x, y }, ports: ctx.ports, selected: null });
  if (item.t === 'control') throw new Error('Controls go on the panel.');
  const id = freshId('n', resolveFrame(ctx.doc.diagram, ctx.frame).nodes.map((n) => n.id));
  const node = item.t === 'structure' ? newStructure(item.kind, id, x, y) : newConst(id, x, y, item.type);
  return { ops: [{ op: 'addNode', frame: ctx.frame, node }], label: `Add ${item.title}`, node: { frame: ctx.frame, id } };
}

/** A panel pick at (x, y) in panel coordinates. Composite controls need the file's face, so the shell loads it. */
export function panelPlaceOps(item: PaletteItem, doc: ProgramDoc, at: { x: number; y: number },
  newId?: () => string): { ops: EditOp[]; label: string } {
  if (item.t !== 'control') throw new Error('Only controls go on the panel.');
  const c = item.control;
  const pt = { x: Math.max(0, snap(at.x)), y: Math.max(0, snap(at.y)) };
  if (c.kind === 'composite') throw new Error('Place composite controls from the Control Palette.');
  return { ops: [addPanelItemOp(doc, c.kind, c.role, pt, newId, c.variant)], label: `Add ${c.title}` };
}

export { addCompositeItemOp };

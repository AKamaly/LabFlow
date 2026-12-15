// Pure builders that turn panel gestures into EditOps. The editor never mutates a doc itself.
import type { ControlKind, DiagramNode, EditOp, PanelItem, ProgramDoc } from '../../shared/model/types';
import { defaultValue } from '../../shared/types/datatype';
import type { ControlDoc } from './composite/control-file';
import { GRID, panelItemDefaults, variantOf } from './defaults';
import { t } from '../i18n';

export const CONTROL_TERMINAL_X = 40;
export const INDICATOR_TERMINAL_X = 640;
export const TERMINAL_STEP = 48;

export function snap(v: number, grid = GRID): number {
  return Math.round(v / grid) * grid;
}

/** Next free terminal slot in the top diagram: left column for controls, right column for indicators. */
export function nextTerminalSlot(doc: ProgramDoc, role: 'control' | 'indicator'): { x: number; y: number } {
  const x = role === 'control' ? CONTROL_TERMINAL_X : INDICATOR_TERMINAL_X;
  const taken = new Set(doc.diagram.nodes.filter((n) => n.x === x).map((n) => n.y));
  let y = TERMINAL_STEP;
  while (taken.has(y)) y += TERMINAL_STEP;
  return { x, y };
}

function freshId(prefix: string, used: Set<string>, newId: () => string): string {
  let id = `${prefix}${newId()}`;
  while (used.has(id)) id = `${prefix}${newId()}`;
  return id;
}

const LABELS: Record<ControlKind, string> = {
  numeric: t('ops.numeric'), slider: t('ops.slider'), gauge: t('ops.gauge'), toggle: t('ops.toggle'), button: t('ops.button'), led: 'LED', text: t('ops.text'),
  textArea: t('ops.textArea'), enum: t('ops.enum'), path: t('ops.path'), resource: t('ops.instrument'), table: t('ops.table'), array: t('ops.array'),
  record: t('ops.record'), chart: t('ops.chart'), graph: t('ops.graph'), xyGraph: t('ops.xyGraph'), errorBox: t('ops.error'), label: t('common.label'), image: t('ops.image'), composite: t('ops.composite'),
  tab: t('ops.tab'), ring: t('ops.ring'), listbox: t('ops.listbox'), multicolumnListbox: t('ops.multicolumnListbox'), tree: t('ops.tree'),
  intensityGraph: t('ops.intensityGraph'), intensityChart: t('ops.intensityChart'), digitalGraph: t('ops.digitalGraph'),
};

export function defaultLabel(kind: ControlKind, role: 'control' | 'indicator', doc: ProgramDoc, variant?: string): string {
  const base = variantOf(kind, variant)?.label ?? LABELS[kind];
  const taken = new Set(doc.panel.items.map((p) => p.label));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  void role;
}

/**
 * One addPanelItem op: the item at (x, y) snapped to the grid, plus its terminal in the next free slot. `variant` is a
 * palette variant of the kind (defaults.ts CONTROL_VARIANTS), such as a vertical slider or a rectangle decoration.
 */
export function addPanelItemOp(
  doc: ProgramDoc, kind: ControlKind, role: 'control' | 'indicator', at: { x: number; y: number },
  newId: () => string = () => globalThis.crypto.randomUUID().slice(0, 8), variant?: string,
): EditOp {
  const d = panelItemDefaults(kind, role, variant);
  const itemIds = new Set(doc.panel.items.map((p) => p.id));
  const nodeIds = new Set(doc.diagram.nodes.map((n) => n.id));
  const id = freshId('p', itemIds, newId);
  const item: PanelItem = { ...d, kind, id, label: defaultLabel(kind, role, doc, variant), x: Math.max(0, snap(at.x)), y: Math.max(0, snap(at.y)) };
  const slot = nextTerminalSlot(doc, role);
  const terminal: DiagramNode = { id: freshId('t', nodeIds, newId), kind: 'terminal', x: slot.x, y: slot.y, config: { item: id } };
  return { op: 'addPanelItem', item, terminal };
}

/**
 * One addPanelItem op for a composite control (a .lfcontrol). The item takes its type from the file's
 * valueType and its box from the file's face; `path` is relative to the program's folder.
 */
export function addCompositeItemOp(
  doc: ProgramDoc, control: ControlDoc, path: string, role: 'control' | 'indicator', at: { x: number; y: number },
  newId: () => string = () => globalThis.crypto.randomUUID().slice(0, 8),
): EditOp {
  const itemIds = new Set(doc.panel.items.map((p) => p.id));
  const nodeIds = new Set(doc.diagram.nodes.map((n) => n.id));
  const id = freshId('p', itemIds, newId);
  const taken = new Set(doc.panel.items.map((p) => p.label));
  let label = control.name;
  for (let n = 2; taken.has(label); n++) label = `${control.name} ${n}`;
  const item: PanelItem = {
    id, kind: 'composite', role, label, showLabel: true, type: control.valueType, value: defaultValue(control.valueType),
    props: { path }, x: Math.max(0, snap(at.x)), y: Math.max(0, snap(at.y)), w: control.panel.width, h: control.panel.height,
  };
  const slot = nextTerminalSlot(doc, role);
  const terminal: DiagramNode = { id: freshId('t', nodeIds, newId), kind: 'terminal', x: slot.x, y: slot.y, config: { item: id } };
  return { op: 'addPanelItem', item, terminal };
}

export interface Box { id: string; x: number; y: number; w: number; h: number }
export type AlignMode = 'left' | 'top' | 'center';

/** Align the boxes to the first one (left edge, top edge, or horizontal centre). Returns only changed positions. */
export function alignBoxes(boxes: Box[], mode: AlignMode): { id: string; x: number; y: number }[] {
  if (boxes.length < 2) return [];
  const ref = boxes[0];
  const out: { id: string; x: number; y: number }[] = [];
  for (const b of boxes.slice(1)) {
    let x = b.x, y = b.y;
    if (mode === 'left') x = ref.x;
    else if (mode === 'top') y = ref.y;
    else x = snap(ref.x + ref.w / 2 - b.w / 2);
    if (x !== b.x || y !== b.y) out.push({ id: b.id, x, y });
  }
  return out;
}

/** Spread three or more boxes so the gaps between them are equal. Ends stay put. */
export function distributeBoxes(boxes: Box[], axis: 'horizontal' | 'vertical'): { id: string; x: number; y: number }[] {
  if (boxes.length < 3) return [];
  const h = axis === 'horizontal';
  const sorted = [...boxes].sort((a, b) => (h ? a.x - b.x : a.y - b.y));
  const size = (b: Box) => (h ? b.w : b.h);
  const start = h ? sorted[0].x : sorted[0].y;
  const last = sorted[sorted.length - 1];
  const end = (h ? last.x : last.y) + size(last);
  const total = sorted.reduce((s, b) => s + size(b), 0);
  const gap = (end - start - total) / (sorted.length - 1);
  const out: { id: string; x: number; y: number }[] = [];
  let pos = start;
  for (const b of sorted) {
    const p = snap(pos);
    const x = h ? p : b.x, y = h ? b.y : p;
    if (x !== b.x || y !== b.y) out.push({ id: b.id, x, y });
    pos += size(b) + gap;
  }
  // Ends must not move: snapping the first and last would shift them off their own spot.
  return out.filter((m) => m.id !== sorted[0].id && m.id !== last.id);
}

/** One updatePanelItem op per control whose current value differs from its stored default. */
export function makeCurrentValuesDefaultOps(doc: ProgramDoc, current: Record<string, unknown>): EditOp[] {
  const ops: EditOp[] = [];
  for (const p of doc.panel.items) {
    if (p.role !== 'control' || !(p.id in current)) continue;
    if (JSON.stringify(current[p.id]) === JSON.stringify(p.value)) continue;
    ops.push({ op: 'updatePanelItem', id: p.id, patch: { value: current[p.id] } });
  }
  return ops;
}

export function moveOps(items: PanelItem[], dx: number, dy: number): EditOp[] {
  return items
    .map((p) => ({ p, x: Math.max(0, snap(p.x + dx)), y: Math.max(0, snap(p.y + dy)) }))
    .filter(({ p, x, y }) => x !== p.x || y !== p.y)
    .map(({ p, x, y }): EditOp => ({ op: 'updatePanelItem', id: p.id, patch: { x, y } }));
}

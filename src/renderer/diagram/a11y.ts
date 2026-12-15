// What a screen reader hears for the diagram. Accessible names for nodes, ports and wires, the DOM ids
// aria-activedescendant points at, and the line announced when the selection changes.
import { STRUCTURE_TITLES } from './create';
import { EXTRA_STRUCTURE_TITLES } from './structure-extras';
import type { StructureKind } from './model';
import type { ExtraStructureKind } from './structure-extras';
import type { DataType } from '../../shared/types/datatype';
import type { FlowNode, PortView } from './to-flow';
import { t } from '../i18n';

/** The DOM id of a node's view, unique per program: aria-activedescendant on the canvas points at it. */
export function a11yNodeId(docId: string, flowId: string): string {
  return `lfn-${docId}-${flowId}`.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** One port: "x, number". Ports with no known type say only their name. */
export function portName(p: Pick<PortView, 'label' | 'typeLabel'>): string {
  return p.typeLabel ? t('a11y.port', { name: p.label, type: p.typeLabel }) : p.label;
}

const list = (ports: readonly Pick<PortView, 'label' | 'typeLabel'>[]) => ports.map(portName).join(', ');

/** The parts of a node the names are built from: the view data of any diagram node type. */
export type NameData =
  | { type: 'lfNode'; title: string; label?: string; inputs: PortView[]; outputs: PortView[]; errors: string[] }
  | { type: 'lfTerminal'; itemLabel: string; typeLabel: string; role: 'control' | 'indicator'; errors: string[] }
  | { type: 'lfConst'; valueText: string; typeLabel: string; errors: string[] }
  | { type: 'lfStructure'; kind: string; frameLabel?: string; errors: string[] };

export function structureTitle(kind: string): string {
  return STRUCTURE_TITLES[kind as StructureKind] ?? EXTRA_STRUCTURE_TITLES[kind as ExtraStructureKind] ?? kind;
}

/** The short name: what wire mode and selection announcements say ("Add", "Numeric control", "Constant 5"). */
export function shortName(d: NameData): string {
  switch (d.type) {
    case 'lfNode': return d.label ? t('a11y.labelled', { label: d.label, title: d.title }) : d.title;
    case 'lfTerminal': return t(d.role === 'control' ? 'a11y.controlTerminal' : 'a11y.indicatorTerminal', { label: d.itemLabel });
    case 'lfConst': return d.valueText ? t('a11y.constant', { value: d.valueText }) : t('a11y.emptyConstant');
    case 'lfStructure': return d.frameLabel ? t('a11y.structureFrame', { title: structureTitle(d.kind), frame: d.frameLabel }) : structureTitle(d.kind);
  }
}

/** The full accessible name of a node's view: its short name, its ports with their types, and its errors. */
export function nodeName(d: NameData): string {
  const parts = [shortName(d)];
  if (d.type === 'lfNode') {
    if (d.inputs.length) parts.push(t('a11y.inputs', { ports: list(d.inputs) }));
    if (d.outputs.length) parts.push(t('a11y.outputs', { ports: list(d.outputs) }));
  } else if (d.type === 'lfTerminal' || d.type === 'lfConst') {
    if (d.typeLabel) parts.push(d.typeLabel);
  }
  if (d.errors.length) parts.push(t('a11y.errors', { count: d.errors.length, first: d.errors[0] }));
  return parts.join('. ');
}

/** A wire: "Wire from Numeric control, value to Add, b". */
export function wireName(from: string, fromPort: string, to: string, toPort: string): string {
  return t('a11y.wire', { from, fromPort, to, toPort });
}

/** What the live region says for a selection: one node's name, a count, or that it is cleared. */
export function selectionAnnouncement(names: readonly string[], wires: number): string {
  const n = names.length + wires;
  if (n === 0) return t('a11y.selectionCleared');
  if (names.length === 1 && wires === 0) return t('a11y.selected', { name: names[0] });
  return t('a11y.selectedCount', { count: n });
}

/** The name parts of an xyflow node. `fmt` turns a constant's value into text (ConstView's formatValue). */
export function nameDataOf(n: FlowNode, fmt: (type: DataType, v: unknown) => string): NameData {
  switch (n.type) {
    case 'lfNode': return { type: 'lfNode', title: n.data.title, label: n.data.label, inputs: n.data.inputs, outputs: n.data.outputs, errors: n.data.errors };
    case 'lfTerminal': return { type: 'lfTerminal', itemLabel: n.data.itemLabel, typeLabel: n.data.typeLabel, role: n.data.role, errors: n.data.errors };
    case 'lfConst': return { type: 'lfConst', valueText: fmt(n.data.type, n.data.value), typeLabel: n.data.typeLabel, errors: n.data.errors };
    default: {
      const d = n.data;
      const frame = d.frames.length > 1 ? d.frames.find((f) => f.id === d.visibleFrame)?.label : undefined;
      return { type: 'lfStructure', kind: d.kind, frameLabel: frame, errors: d.errors };
    }
  }
}

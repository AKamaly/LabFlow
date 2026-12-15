// Editor data for the structure kinds built in src/engine/structures/: palette titles,
// new-node defaults and frame labels. Kept apart from model.ts and create.ts so other lanes' structure kinds
// merge cleanly.
// DiagramEditor.tsx puts EXTRA_STRUCTURE_KINDS in the Structures palette; StructureView draws them (loop.timed as a
// loop, disable.* and inplace as framed structures) and the inspector shows StructureSettings for them.
import type { DiagramNode, Frame } from '../../shared/model/types';
import { wireClass, type DataType, type WireClass } from '../../shared/types/datatype';
import { t } from '../../shared/i18n';

export const EXTRA_STRUCTURE_KINDS = ['loop.timed', 'disable.cond', 'disable.always', 'inplace'] as const;
export type ExtraStructureKind = (typeof EXTRA_STRUCTURE_KINDS)[number];

export const EXTRA_STRUCTURE_TITLES: Record<ExtraStructureKind, string> = {
  'loop.timed': t('structureExtras.timedLoop'),
  'disable.cond': t('structureExtras.conditionalDisable'),
  'disable.always': t('structureExtras.disable'),
  inplace: t('structureExtras.inPlaceElement'),
};

export function isExtraStructure(kind: string): kind is ExtraStructureKind {
  return (EXTRA_STRUCTURE_KINDS as readonly string[]).includes(kind);
}

const emptyFrame = (id: string, extra: Partial<Frame> = {}): Frame => ({ id, ...extra, diagram: { nodes: [], wires: [], notes: [] } });

/** A new structure of one of the extra kinds, with the settings its compiler needs. */
export function newExtraStructure(kind: ExtraStructureKind, id: string, x: number, y: number): DiagramNode {
  const base = { id, kind, x, y, w: 320, h: 200 };
  switch (kind) {
    case 'loop.timed':
      return { ...base, config: { periodMs: 10, offsetMs: 0, priority: 100, tunnels: [], shifts: [] }, frames: [emptyFrame('f0')] };
    case 'disable.cond':
      return { ...base, config: { tunnels: [] }, frames: [emptyFrame('f0', { config: { condition: 'TARGET == "mac"' } }), emptyFrame('f1', { isDefault: true })] };
    case 'disable.always':
      return { ...base, config: { tunnels: [] }, frames: [emptyFrame('f0', { config: { enabled: true } }), emptyFrame('f1')] };
    case 'inplace':
      return { ...base, config: { pairs: [], tunnels: [] }, frames: [emptyFrame('f0')] };
  }
}

/** The header text of a frame of an extra structure kind. */
export function extraFrameLabel(kind: string, frame: Frame, index: number): string {
  if (kind === 'disable.cond') {
    if (frame.isDefault) return t('model.default');
    const c = frame.config?.['condition'];
    return typeof c === 'string' && c.trim() ? c : t('structureExtras.frameNoCondition', { index });
  }
  if (kind === 'disable.always') return frame.config?.['enabled'] === true ? t('structureExtras.enabled') : t('structureExtras.disabled');
  return '';
}

// ---- In Place Element border pairs (shell integration 3) ------------------------------------------------------

/** One border pair of an In Place Element structure, as the diagram draws it. */
export interface InplacePairView {
  id: string;
  kind: 'index' | 'field' | 'attr';
  name?: string;
  /** The text on the border squares: [i], .field or @attr. */
  label: string;
  /** Wire class of the container (outside) and of the element (inside). */
  containerClass: WireClass;
  elementClass: WireClass;
}

/** The pairs of an `inplace` node with wire classes from the container wired into each (undefined: not wired yet). */
export function inplacePairViews(n: DiagramNode, containerType: (pairId: string) => DataType | undefined): InplacePairView[] {
  const raw = Array.isArray(n.config['pairs']) ? (n.config['pairs'] as { id?: unknown; kind?: unknown; name?: unknown; type?: unknown }[]) : [];
  const out: InplacePairView[] = [];
  for (const p of raw) {
    if (typeof p.id !== 'string' || (p.kind !== 'index' && p.kind !== 'field' && p.kind !== 'attr')) continue;
    const name = typeof p.name === 'string' ? p.name : undefined;
    const c = containerType(p.id);
    let elem: DataType | undefined;
    if (p.kind === 'index') elem = c?.k === 'array' ? c.of : undefined;
    else if (p.kind === 'field') elem = c?.k === 'record' ? c.fields.find((f) => f.name === name)?.type : undefined;
    else elem = p.type && typeof p.type === 'object' ? (p.type as DataType) : { k: 'variant' };
    out.push({
      id: p.id, kind: p.kind, ...(name ? { name } : {}),
      label: p.kind === 'index' ? t('structureExtras.i') : p.kind === 'field' ? `.${name ?? '?'}` : `@${name ?? '?'}`,
      containerClass: c ? wireClass(c) : 'other', elementClass: elem ? wireClass(elem) : 'other',
    });
  }
  return out;
}

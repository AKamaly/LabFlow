// New nodes the diagram can place by itself: constants and structures.
import { defaultValue, type DataType } from '../../shared/types/datatype';
import type { DiagramNode } from '../../shared/model/types';
import type { StructureKind } from './model';
import { t } from '../i18n';

export const STRUCTURE_TITLES: Record<StructureKind, string> = {
  'loop.for': t('create.forLoop'), 'loop.while': t('create.whileLoop'), case: t('create.case'), sequence: t('create.sequence'), event: t('create.eventStructure'),
};

export function newConst(id: string, x: number, y: number, type: DataType = { k: 'f64' }): DiagramNode {
  return { id, kind: 'const', x, y, config: { type, value: defaultValue(type) } };
}

export function newStructure(kind: StructureKind, id: string, x: number, y: number): DiagramNode {
  const empty = () => ({ nodes: [], wires: [], notes: [] });
  if (kind === 'event') {
    // Starts with one frame that runs on timeout; Edit Events adds panel events.
    return { id, kind, x, y, w: 320, h: 200, config: { tunnels: [], dynamic: [] }, frames: [{ id: 'f0', isTimeout: true, events: [], diagram: empty() }] };
  }
  const config: Record<string, unknown> = { tunnels: [], shifts: [] };
  if (kind === 'loop.while') config['stopWhen'] = 'true';
  const frames = kind === 'case'
    ? [{ id: 'f0', match: ['true'], diagram: empty() }, { id: 'f1', match: ['false'], diagram: empty() }]
    : [{ id: 'f0', diagram: empty() }];
  return { id, kind, x, y, w: 320, h: 200, config, frames };
}

/** Types offered for constants and shift registers. */
export const SIMPLE_TYPES: { label: string; type: DataType }[] = [
  { label: t('create.number'), type: { k: 'f64' } },
  { label: t('create.integer'), type: { k: 'i32' } },
  { label: t('create.unsignedInteger'), type: { k: 'u32' } },
  { label: t('create.trueFalse'), type: { k: 'bool' } },
  { label: t('ops.text'), type: { k: 'string' } },
  { label: t('ops.path'), type: { k: 'path' } },
  { label: t('create.listOfNumbers'), type: { k: 'array', of: { k: 'f64' } } },
  { label: t('ops.error'), type: { k: 'error' } },
];

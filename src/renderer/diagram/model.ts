// Small helpers for diagram structure conventions (see shared/model/types.ts).
import type { DataType } from '../../shared/types/datatype';
import type { DiagramNode, FramePath, TunnelMode } from '../../shared/model/types';
import { t as tr } from '../../shared/i18n';

export const STRUCTURE_KINDS = ['loop.for', 'loop.while', 'case', 'sequence', 'event'] as const;
export type StructureKind = (typeof STRUCTURE_KINDS)[number];

export interface Tunnel { id: string; dir: 'in' | 'out'; mode: TunnelMode; useDefault?: boolean }
export interface Shift { id: string; type: DataType }

export function isStructure(kind: string): kind is StructureKind {
  return (STRUCTURE_KINDS as readonly string[]).includes(kind);
}

export function isLoop(kind: string): boolean {
  return kind === 'loop.for' || kind === 'loop.while' || kind === 'loop.timed';
}

export function tunnelsOf(n: DiagramNode): Tunnel[] {
  const t = n.config['tunnels'];
  return Array.isArray(t) ? (t as Tunnel[]) : [];
}

export function shiftsOf(n: DiagramNode): Shift[] {
  const s = n.config['shifts'];
  return Array.isArray(s) ? (s as Shift[]) : [];
}

/** The frame path of frame `frameId` of structure `nodeId` that sits in `frame`. */
export function innerFrame(frame: FramePath, nodeId: string, frameId: string): FramePath {
  return frame ? `${frame}/${nodeId}/${frameId}` : `${nodeId}/${frameId}`;
}

/** For 'a/f0/b/f1' returns { parent: 'a/f0', node: 'b', frameId: 'f1' }; null for the top frame. */
export function splitFrame(frame: FramePath): { parent: FramePath; node: string; frameId: string } | null {
  if (!frame) return null;
  const parts = frame.split('/');
  return { parent: parts.slice(0, -2).join('/'), node: parts[parts.length - 2], frameId: parts[parts.length - 1] };
}

/** A diagram-wide unique id for a node or wire: its frame path plus its id. */
export function flowId(frame: FramePath, id: string): string {
  return frame ? `${frame}/${id}` : id;
}

/** A fresh id with `prefix` that is not in `taken`. */
export function freshId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let i = 1; ; i++) if (!used.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

/** Display label for a case or sequence frame. */
export function frameLabel(kind: string, index: number, match: string[] | undefined, isDefault: boolean | undefined): string {
  if (kind === 'sequence') return String(index);
  const m = match?.length ? match.join(', ') : '';
  if (isDefault) return m ? tr('model.matchDefault', { match: m }) : tr('model.default');
  return m || tr('model.noMatch');
}

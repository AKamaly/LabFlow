// Delete in a Classic diagram window. The editor's own Delete key listens on the opener's document, so a
// Classic window deletes the mirror's selection itself, the same way: one deleteItems op per frame, deepest
// frames first, nothing inside a structure that goes too, and never a terminal (its panel item owns it).
import { resolveFrame } from '../../shared/model/apply';
import type { EditOp, FramePath, ProgramDoc } from '../../shared/model/types';
import { isStructure } from '../diagram/model';
import { isExtraStructure } from '../diagram/structure-extras';

export interface SelectedItem { frame: FramePath; id: string; type: 'node' | 'wire' }

export function deleteSelectionOps(doc: ProgramDoc, items: SelectedItem[]): { ops: EditOp[]; terminals: number } {
  const kindOf = (frame: FramePath, id: string): string | undefined => {
    try {
      return resolveFrame(doc.diagram, frame).nodes.find((n) => n.id === id)?.kind;
    } catch {
      return undefined;
    }
  };
  const gone = items.filter((i) => i.type === 'node' && (isStructure(kindOf(i.frame, i.id) ?? '') || isExtraStructure(kindOf(i.frame, i.id) ?? '')))
    .map((i) => (i.frame ? `${i.frame}/${i.id}/` : `${i.id}/`));
  const inGone = (frame: FramePath) => gone.some((g) => `${frame}/`.startsWith(g));
  const byFrame = new Map<FramePath, string[]>();
  let terminals = 0;
  for (const i of items) {
    if (inGone(i.frame)) continue;
    if (i.type === 'node' && kindOf(i.frame, i.id) === 'terminal') {
      terminals++;
      continue;
    }
    byFrame.set(i.frame, [...new Set([...(byFrame.get(i.frame) ?? []), i.id])]);
  }
  const ops: EditOp[] = [...byFrame].sort((a, b) => b[0].length - a[0].length).map(([frame, ids]) => ({ op: 'deleteItems', frame, ids }));
  return { ops, terminals };
}

// Quick Add with a port selected: connect the new node's first assignable port to it.
import { isAssignable, type DataType } from '../../shared/types/datatype';
import type { Wire } from '../../shared/model/types';
import type { ResolvedPort } from '../../engine/registry';

export interface SelectedPort { node: string; port: string; dir: 'out' | 'in'; type: DataType }

/**
 * The wire from the selected port to the new node, or null when no port fits.
 * A selected output feeds the new node's first input it can be assigned to.
 * A selected input is fed by the new node's first output assignable to it.
 */
export function autoWire(
  newNodeId: string, newInputs: ResolvedPort[], newOutputs: ResolvedPort[], selected: SelectedPort, wireId: string,
): Wire | null {
  if (selected.dir === 'out') {
    const target = newInputs.find((p) => isAssignable(selected.type, p.type) !== false);
    if (!target) return null;
    return { id: wireId, from: { node: selected.node, port: selected.port }, to: { node: newNodeId, port: target.id } };
  }
  const source = newOutputs.find((p) => isAssignable(p.type, selected.type) !== false);
  if (!source) return null;
  return { id: wireId, from: { node: newNodeId, port: source.id }, to: { node: selected.node, port: selected.port } };
}

// The ops for one new wire between two ports (the editor's onConnect, shared with the click-to-wire test):
// one connect in the same frame, or the tunnel route across a structure boundary.
import { resolveFrame } from '../../shared/model/apply';
import type { EditOp, FramePath, PortRef, ProgramDoc } from '../../shared/model/types';
import { routeWireAcrossBoundary } from './boundary';
import { freshId } from './model';
import { parseHandle, type FlowNode } from './to-flow';

export interface WireEnd { frame: FramePath; ref: PortRef }

export function connectOps(doc: ProgramDoc, from: WireEnd, to: WireEnd): EditOp[] {
  if (from.frame === to.frame) {
    const id = freshId('w', resolveFrame(doc.diagram, from.frame).wires.map((w) => w.id));
    return [{ op: 'connect', frame: from.frame, wire: { id, from: from.ref, to: to.ref } }];
  }
  return routeWireAcrossBoundary(doc, from, to);
}

/**
 * Where an xyflow handle on a drawn node lands in the model: the frame and port ref a wire end uses. A structure's
 * inner handles (`ii:`, `io:`) are the frame's `@in` and `@out` ends. Shared by mouse and keyboard wiring.
 */
export function endpointFromFlow(n: FlowNode | undefined, handle: string | null | undefined): (WireEnd & { flow: FlowNode }) | null {
  const h = parseHandle(handle);
  if (!n || !h) return null;
  if (h.side === 'ii' || h.side === 'io') {
    if (n.type !== 'lfStructure') return null;
    return { frame: n.data.innerFrame, ref: { node: h.side === 'ii' ? '@in' : '@out', port: h.port }, flow: n };
  }
  return { frame: n.data.frame, ref: { node: n.data.nodeId, port: h.port }, flow: n };
}

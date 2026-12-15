// Applies a Find result to the mirror: opens the program, shows the right surface and frames, and selects the item.
import type { FramePath } from '../../shared/model/types';
import { frameKey, useMirror } from '../store/mirror';
import type { FindResult } from './find';

/** Every structure and frame on the way to `frame`, as `[nodeId, frameId]` pairs. */
export function framePathSteps(frame: FramePath): [string, string][] {
  const parts = frame ? frame.split('/') : [];
  const steps: [string, string][] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) steps.push([parts[i], parts[i + 1]]);
  return steps;
}

export function jumpTo(r: FindResult): void {
  const s = useMirror.getState();
  s.setActive(r.docId);
  if (r.target === 'panelItem') {
    if (s.viewMode[r.docId] === 'diagram') s.setViewMode(r.docId, 'split');
    s.select({ kind: 'panelItem', docId: r.docId, ids: [r.id] });
    return;
  }
  if (s.viewMode[r.docId] === 'panel') s.setViewMode(r.docId, 'diagram');
  // Case and Sequence structures must show the frame that holds the hit (key: `<docId>|<frame>|<nodeId>`).
  let parent: FramePath = '';
  for (const [nodeId, frameId] of framePathSteps(r.frame)) {
    s.setVisibleFrame(frameKey(r.docId, parent, nodeId), frameId);
    parent = parent === '' ? `${nodeId}/${frameId}` : `${parent}/${nodeId}/${frameId}`;
  }
  if (r.target === 'node') s.select({ kind: 'diagram', docId: r.docId, items: [{ frame: r.frame, id: r.id, type: 'node' }] });
}

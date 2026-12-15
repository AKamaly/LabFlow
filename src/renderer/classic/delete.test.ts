import { describe, expect, it } from 'vitest';
import { applyOp } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import type { ProgramDoc } from '../../shared/model/types';
import { newConst, newStructure } from '../diagram/create';
import { addPanelItemOp } from '../panel/ops';
import { deleteSelectionOps } from './delete';

function doc(): ProgramDoc {
  let d = newProgram('A');
  d = applyOp(d, { op: 'addNode', frame: '', node: newStructure('loop.for', 'L', 0, 0) });
  d = applyOp(d, { op: 'addNode', frame: 'L/f0', node: newConst('c1', 10, 10) });
  d = applyOp(d, { op: 'addNode', frame: '', node: newConst('c2', 400, 10) });
  d = applyOp(d, addPanelItemOp(d, 'numeric', 'control', { x: 0, y: 0 }, () => 'p1'));
  return d;
}

describe('Classic Delete', () => {
  it('deletes a structure without addressing what was inside it, and skips terminals', () => {
    const d = doc();
    const t = d.diagram.nodes.find((n) => n.kind === 'terminal')!;
    const r = deleteSelectionOps(d, [
      { frame: '', id: 'L', type: 'node' }, { frame: 'L/f0', id: 'c1', type: 'node' },
      { frame: '', id: 'c2', type: 'node' }, { frame: '', id: t.id, type: 'node' },
    ]);
    expect(r).toEqual({ ops: [{ op: 'deleteItems', frame: '', ids: ['L', 'c2'] }], terminals: 1 });
  });

  it('deletes deeper frames first', () => {
    const r = deleteSelectionOps(doc(), [{ frame: '', id: 'c2', type: 'node' }, { frame: 'L/f0', id: 'c1', type: 'node' }]);
    expect(r.ops.map((o) => (o as { frame: string }).frame)).toEqual(['L/f0', '']);
  });
});

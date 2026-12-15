// Click-to-wire: xyflow's connectOnClick (on by default) calls the diagram's onConnect after a click on one port
// and a click on another; onConnect sends connectOps. The Electron e2e (e2e/classic.spec.ts) clicks real ports.
import { describe, expect, it } from 'vitest';
import { applyOp } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import { newConst } from '../diagram/create';
import { connectOps } from '../diagram/connect-ops';

describe('click-to-wire', () => {
  it('a click on an output and a click on an input make exactly one connect op', () => {
    let doc = newProgram('A');
    doc = applyOp(doc, { op: 'addNode', frame: '', node: newConst('c1', 0, 0) });
    doc = applyOp(doc, { op: 'addNode', frame: '', node: { id: 'n1', kind: 'num.add', x: 160, y: 0, config: {} } });
    const ops = connectOps(doc, { frame: '', ref: { node: 'c1', port: 'value' } }, { frame: '', ref: { node: 'n1', port: 'a' } });
    expect(ops).toEqual([{ op: 'connect', frame: '', wire: { id: 'w1', from: { node: 'c1', port: 'value' }, to: { node: 'n1', port: 'a' } } }]);
  });
});

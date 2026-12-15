import { describe, expect, it } from 'vitest';
import type { Diagram } from '../../shared/model/types';
import { copyItems, pasteOps } from './clipboard';

const d: Diagram = {
  nodes: [
    { id: 'n1', kind: 'const', x: 0, y: 0, config: { type: { k: 'f64' }, value: 1 } },
    { id: 'n2', kind: 'num.inc', x: 80, y: 0, config: {} },
    { id: 'n3', kind: 'num.inc', x: 160, y: 0, config: {} },
  ],
  wires: [
    { id: 'w1', from: { node: 'n1', port: 'value' }, to: { node: 'n2', port: 'x' } },
    { id: 'w2', from: { node: 'n2', port: 'value' }, to: { node: 'n3', port: 'x' } },
  ],
  notes: [],
};

describe('clipboard', () => {
  it('copies the selection with its internal wires and pastes with new ids offset by 24', () => {
    const clip = copyItems(d, ['n1', 'n2']);
    expect(clip.wires.map((w) => w.id)).toEqual(['w1']);
    const { ops, ids } = pasteOps(clip, '', d);
    expect(ids).toEqual(['n4', 'n5']);
    expect(ops[0]).toMatchObject({ op: 'addNode', node: { id: 'n4', x: 24, y: 24 } });
    expect(ops[2]).toMatchObject({ op: 'connect', wire: { id: 'w3', from: { node: 'n4' }, to: { node: 'n5' } } });
  });

  it('a copy never lands exactly on a node already there: paste with no offset, or twice in a row', () => {
    const clip = copyItems(d, ['n2']);
    const once = pasteOps(clip, '', d, 0);
    expect(once.ops[0]).toMatchObject({ node: { x: 104, y: 24 } });
    const after: Diagram = { ...d, nodes: [...d.nodes, { id: 'n4', kind: 'num.inc', x: 104, y: 24, config: {} }] };
    expect(pasteOps(clip, '', after).ops[0]).toMatchObject({ node: { x: 128, y: 48 } });
  });

  it('pastes at a point: the top-left copied node goes where the user right-clicked', () => {
    const clip = copyItems(d, ['n2', 'n3']);
    const { ops } = pasteOps(clip, 'L/f0', { nodes: [], wires: [], notes: [] }, 0, { x: 40, y: 64 });
    expect(ops.slice(0, 2)).toMatchObject([{ frame: 'L/f0', node: { x: 40, y: 64 } }, { node: { x: 120, y: 64 } }]);
  });
});

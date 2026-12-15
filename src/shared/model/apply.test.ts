import { describe, expect, it } from 'vitest';
import { OpError, applyOp } from './apply';
import { baseDoc, item, node } from './test-fixtures';
import type { ProgramDoc, Wire } from './types';

const wire = (id: string, from: string, fp: string, to: string, tp: string): Wire =>
  ({ id, from: { node: from, port: fp }, to: { node: to, port: tp } });

function withWires(): ProgramDoc {
  let d = baseDoc();
  d = applyOp(d, { op: 'connect', frame: '', wire: wire('w1', 'n1', 'out', 'n2', 'a') });
  d = applyOp(d, { op: 'connect', frame: '', wire: wire('w2', 'n1', 'out', 'n2', 'b') });
  return d;
}

describe('applyOp', () => {
  it('connect replaces the existing wire on an input', () => {
    let d = baseDoc();
    d = applyOp(d, { op: 'connect', frame: '', wire: wire('w1', 'n1', 'out', 'n2', 'a') });
    d = applyOp(d, { op: 'connect', frame: '', wire: wire('w2', 'n5', 'tun:t', 'n2', 'a') });
    expect(d.diagram.wires).toEqual([wire('w2', 'n5', 'tun:t', 'n2', 'a')]);
  });
  it('deleting a node removes its wires', () => {
    const d = applyOp(withWires(), { op: 'deleteItems', frame: '', ids: ['n1'] });
    expect(d.diagram.nodes.map((n) => n.id)).toEqual(['n2', 'n5']);
    expect(d.diagram.wires).toEqual([]);
  });
  it('deleting a panel item removes its terminal and wires', () => {
    let d = baseDoc();
    d = applyOp(d, { op: 'addPanelItem', item: item('p1'), terminal: node('t1', 'terminal', 0, 0, { config: { item: 'p1' } }) });
    d = applyOp(d, { op: 'connect', frame: '', wire: wire('w1', 't1', 'value', 'n2', 'a') });
    d = applyOp(d, { op: 'setConnector', inputs: ['p1'], outputs: [] });
    d = applyOp(d, { op: 'deletePanelItems', ids: ['p1'] });
    expect(d.panel.items).toEqual([]);
    expect(d.diagram.nodes.find((n) => n.id === 't1')).toBeUndefined();
    expect(d.diagram.wires).toEqual([]);
    expect(d.connector.inputs).toEqual([]);
  });
  it('applyOp on a nested frame path edits only that frame', () => {
    const before = baseDoc();
    const d = applyOp(before, { op: 'addNode', frame: 'n5/f1', node: node('m2', 'num.dec', 50, 0) });
    const loop = d.diagram.nodes.find((n) => n.id === 'n5')!;
    expect(loop.frames![1].diagram.nodes.map((n) => n.id)).toEqual(['m1', 'm2']);
    expect(loop.frames![0].diagram.nodes).toEqual([]);
    expect(d.diagram.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n5']);
    expect(before.diagram.nodes[2].frames![1].diagram.nodes).toHaveLength(1);
  });
  it('unknown frame path throws OpError', () => {
    expect(() => applyOp(baseDoc(), { op: 'addNode', frame: 'n5/f9', node: node('x') })).toThrow(OpError);
    expect(() => applyOp(baseDoc(), { op: 'addNode', frame: 'nope/f0', node: node('x') })).toThrow(OpError);
    expect(() => applyOp(baseDoc(), { op: 'addNode', frame: 'n1/f0', node: node('x') })).toThrow(OpError);
  });

  // Extra coverage beyond the brief.
  it('is pure: the input doc is untouched', () => {
    const before = baseDoc();
    const snapshot = JSON.parse(JSON.stringify(before));
    applyOp(before, { op: 'moveNodes', frame: '', moves: [{ id: 'n1', x: 9, y: 9 }] });
    expect(before).toEqual(snapshot);
  });
  it('moves, resizes, labels and merges config', () => {
    let d = baseDoc();
    d = applyOp(d, { op: 'moveNodes', frame: '', moves: [{ id: 'n1', x: 10, y: 20 }] });
    d = applyOp(d, { op: 'resizeNode', frame: '', id: 'n5', w: 400, h: 300 });
    d = applyOp(d, { op: 'setLabel', frame: 'n5/f1', id: 'm1', label: 'next' });
    d = applyOp(d, { op: 'setNodeConfig', frame: '', id: 'n5', config: { stopWhen: 'false' } });
    expect(d.diagram.nodes[0]).toMatchObject({ x: 10, y: 20 });
    expect(d.diagram.nodes[2]).toMatchObject({ w: 400, h: 300, config: { tunnels: [], shifts: [], stopWhen: 'false' } });
    expect(d.diagram.nodes[2].frames![1].diagram.nodes[0].label).toBe('next');
  });
  it('deletes wires and notes by id, and refuses unknown ids', () => {
    let d = applyOp(withWires(), { op: 'deleteItems', frame: '', ids: ['w1', 'note1'] });
    expect(d.diagram.wires.map((w) => w.id)).toEqual(['w2']);
    expect(d.diagram.notes).toEqual([]);
    expect(() => applyOp(d, { op: 'deleteItems', frame: '', ids: ['ghost'] })).toThrow(OpError);
  });
  it('connect inside a frame accepts @in and @out, and refuses missing nodes', () => {
    const d = applyOp(baseDoc(), { op: 'connect', frame: 'n5/f1', wire: wire('iw', '@in', 'i', 'm1', 'x') });
    expect(d.diagram.nodes[2].frames![1].diagram.wires).toHaveLength(1);
    expect(() => applyOp(baseDoc(), { op: 'connect', frame: '', wire: wire('w', '@in', 'i', 'n2', 'a') })).toThrow(OpError);
    expect(() => applyOp(baseDoc(), { op: 'connect', frame: '', wire: wire('w', 'n1', 'out', 'ghost', 'a') })).toThrow(OpError);
  });
  it('adds, matches and removes frames', () => {
    let d = applyOp(baseDoc(), { op: 'addFrame', frame: '', node: 'n5', at: 1,
      newFrame: { id: 'fx', diagram: { nodes: [], wires: [], notes: [] } } });
    expect(d.diagram.nodes[2].frames!.map((f) => f.id)).toEqual(['f0', 'fx', 'f1']);
    d = applyOp(d, { op: 'setFrameMatch', frame: '', node: 'n5', frameId: 'fx', match: ['1..3'], isDefault: true });
    expect(d.diagram.nodes[2].frames![1]).toMatchObject({ match: ['1..3'], isDefault: true });
    d = applyOp(d, { op: 'removeFrame', frame: '', node: 'n5', frameId: 'f0' });
    d = applyOp(d, { op: 'removeFrame', frame: '', node: 'n5', frameId: 'fx' });
    expect(() => applyOp(d, { op: 'removeFrame', frame: '', node: 'n5', frameId: 'f1' }))
      .toThrow('A structure needs at least one frame.');
  });
  it('updates panel items, connector, meta and replaces a diagram', () => {
    let d = applyOp(baseDoc(), { op: 'addPanelItem', item: item('p1'), terminal: node('t1', 'terminal', 0, 0, { config: { item: 'p1' } }) });
    d = applyOp(d, { op: 'updatePanelItem', id: 'p1', patch: { label: 'Volts', value: 3 } });
    expect(d.panel.items[0]).toMatchObject({ id: 'p1', label: 'Volts', value: 3 });
    expect(() => applyOp(d, { op: 'setConnector', inputs: ['ghost'], outputs: [] })).toThrow(OpError);
    d = applyOp(d, { op: 'setMeta', name: 'B', icon: { text: 'B', glyph: 'wave' } });
    expect(d).toMatchObject({ name: 'B', description: '', icon: { text: 'B', glyph: 'wave' } });
    d = applyOp(d, { op: 'replaceDiagram', frame: 'n5/f0', diagram: { nodes: [node('k1')], wires: [], notes: [] } });
    expect(d.diagram.nodes[2].frames![0].diagram.nodes.map((n) => n.id)).toEqual(['k1']);
  });
  it('refuses duplicate node ids', () => {
    expect(() => applyOp(baseDoc(), { op: 'addNode', frame: '', node: node('n1') })).toThrow(OpError);
  });
});

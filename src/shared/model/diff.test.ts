import { describe, expect, it } from 'vitest';
import { describeDiff, diffPrograms } from './diff';
import { baseDoc, item, node } from './test-fixtures';
import type { ProgramDoc } from './types';

const clone = (d: ProgramDoc): ProgramDoc => structuredClone(d);

describe('diffPrograms', () => {
  it('reports no change for equal programs', () => {
    expect(diffPrograms(baseDoc(), baseDoc()).isEmpty).toBe(true);
  });

  it('diff reports a changed constant value by key', () => {
    const a = baseDoc();
    a.diagram.nodes.push(node('c1', 'const', 10, 10, { config: { type: { k: 'f64' }, value: 3 } }));
    const b = clone(a);
    b.diagram.nodes.find((n) => n.id === 'c1')!.config.value = 5;
    const d = diffPrograms(a, b);
    expect(d.nodes.changed).toEqual([{ frame: '', id: 'c1', changes: [{ path: 'config.value', before: 3, after: 5 }] }]);
    expect(d.nodes.added).toEqual([]);
    expect(d.isEmpty).toBe(false);
  });

  it('lists added and removed nodes, wires and panel items, including inside frames', () => {
    const a = baseDoc();
    const b = clone(a);
    b.diagram.nodes = b.diagram.nodes.filter((n) => n.id !== 'n2');
    b.diagram.nodes.find((n) => n.id === 'n5')!.frames![1].diagram.nodes.push(node('m2'));
    b.diagram.wires.push({ id: 'w1', from: { node: 'n1', port: 'out' }, to: { node: 'n1', port: 'in' } });
    b.panel.items.push(item('p1'));
    const d = diffPrograms(a, b);
    expect(d.nodes.removed.map((e) => e.id)).toEqual(['n2']);
    expect(d.nodes.added).toMatchObject([{ id: 'm2', frame: 'n5/f1' }]);
    expect(d.wires.added.map((e) => e.id)).toEqual(['w1']);
    expect(d.panelItems.added.map((e) => e.id)).toEqual(['p1']);
  });

  it('ignores moves under 8 px and reports larger ones', () => {
    const a = baseDoc();
    const small = clone(a);
    small.diagram.nodes[0].x += 7;
    small.diagram.nodes[0].y -= 7;
    expect(diffPrograms(a, small).isEmpty).toBe(true);
    const big = clone(a);
    big.diagram.nodes[0].x += 8;
    expect(diffPrograms(a, big).nodes.changed[0].changes.map((c) => c.path)).toEqual(['x']);
  });

  it('reports meta, connector and per-key panel changes', () => {
    const a = baseDoc();
    a.panel.items.push(item('p1'));
    const b = clone(a);
    b.name = 'Renamed';
    b.connector.inputs = ['p1'];
    b.panel.items[0].props = { unit: 'V' };
    const d = diffPrograms(a, b);
    expect(d.meta).toEqual([{ path: 'name', before: 'Test', after: 'Renamed' }]);
    expect(d.connector.map((c) => c.path)).toEqual(['connector.inputs']);
    expect(d.panelItems.changed[0].changes).toEqual([{ path: 'props.unit', before: undefined, after: 'V' }]);
  });

  it('describeDiff gives one row per change', () => {
    const a = baseDoc();
    const b = clone(a);
    b.diagram.nodes[0].label = 'Sum';
    b.diagram.nodes.push(node('n9'));
    const rows = describeDiff(diffPrograms(a, b));
    expect(rows.map((r) => r.change)).toEqual(['added', 'changed']);
    expect(rows[1].text).toContain('label');
  });
});

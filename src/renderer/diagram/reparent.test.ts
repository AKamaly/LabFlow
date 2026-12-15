import { describe, expect, it } from 'vitest';
import { applyOp, resolveFrame } from '../../shared/model/apply';
import { newProgram, programSchema } from '../../shared/model/schema';
import type { DiagramNode, ProgramDoc, Wire } from '../../shared/model/types';
import { reparentOps } from './reparent';
import { tunnelsOf } from './model';

const frame = (id: string, nodes: DiagramNode[] = [], wires: Wire[] = []) => ({ id, diagram: { nodes, wires, notes: [] } });
const whileLoop = (id: string, nodes: DiagramNode[] = [], wires: Wire[] = [], tunnels: unknown[] = []): DiagramNode =>
  ({ id, kind: 'loop.while', x: 200, y: 0, w: 320, h: 200, config: { tunnels, shifts: [], stopWhen: 'true' }, frames: [frame('f0', nodes, wires)] });
const w = (id: string, from: string, to: string): Wire => {
  const s = (x: string) => ({ node: x.slice(0, x.indexOf('.')), port: x.slice(x.indexOf('.') + 1) });
  return { id, from: s(from), to: s(to) };
};
const BOOL = { k: 'bool' } as const;

/** A Stop button and a number feeding a while loop: the classic first program, wired before the drag. */
function stopDoc(): ProgramDoc {
  const d = newProgram('T');
  d.panel.items.push(
    { id: 'stop', kind: 'button', role: 'control', label: 'Stop', showLabel: true, x: 0, y: 0, w: 88, h: 32, type: BOOL, value: false, props: { mechanical: 'latch' } },
    { id: 'chart', kind: 'chart', role: 'indicator', label: 'Chart', showLabel: true, x: 0, y: 40, w: 360, h: 200, type: { k: 'f64' }, value: 0, props: {} },
  );
  d.diagram.nodes.push(
    { id: 't1', kind: 'terminal', x: 40, y: 40, config: { item: 'stop' } },
    { id: 't2', kind: 'terminal', x: 640, y: 40, config: { item: 'chart' } },
    whileLoop('L', [{ id: 'r', kind: 'num.random', x: 40, y: 40, config: {} }],
      [w('w1', '@in.tun:t1', '@out.stop'), w('w2', 'r.value', '@out.tun:t2')],
      [{ id: 't1', dir: 'in', mode: 'value' }, { id: 't2', dir: 'out', mode: 'last' }]),
  );
  d.diagram.wires.push(w('w1', 't1.value', 'L.tun:t1'), w('w2', 'L.tun:t2', 't2.value'));
  return d;
}

const run = (d: ProgramDoc, ops: { op: string }[]) => (ops as Parameters<typeof applyOp>[1][]).reduce(applyOp, d);
const valid = (d: ProgramDoc) => expect(programSchema.safeParse(d).success).toBe(true);

describe('reparentOps', () => {
  it('a control terminal dragged into the loop it fed wires straight to the stop terminal and drops the tunnel', () => {
    const d = stopDoc();
    const r = reparentOps(d, '', [{ id: 't1', x: 24, y: 120 }], 'L/f0')!;
    const after = run(d, r.ops);
    valid(after);
    expect(after.diagram.nodes.map((n) => n.id)).toEqual(['t2', 'L']);
    const inner = resolveFrame(after.diagram, 'L/f0');
    expect(inner.nodes.find((n) => n.id === 't1')).toMatchObject({ kind: 'terminal', x: 24, y: 120, config: { item: 'stop' } });
    expect(inner.wires).toContainEqual(expect.objectContaining({ from: { node: 't1', port: 'value' }, to: { node: '@out', port: 'stop' } }));
    expect(tunnelsOf(after.diagram.nodes[1]).map((t) => t.id)).toEqual(['t2']);
    expect(r.dropped).toBe(0);
  });

  it('an indicator dragged into the loop reads the inner value directly and the out tunnel goes', () => {
    const d = stopDoc();
    const r = reparentOps(d, '', [{ id: 't2', x: 200, y: 40 }], 'L/f0')!;
    const after = run(d, r.ops);
    valid(after);
    const inner = resolveFrame(after.diagram, 'L/f0');
    expect(inner.wires).toContainEqual(expect.objectContaining({ from: { node: 'r', port: 'value' }, to: { node: 't2', port: 'value' } }));
    expect(tunnelsOf(after.diagram.nodes.find((n) => n.id === 'L')!).map((t) => t.id)).toEqual(['t1']);
  });

  it('both terminals dragged in together leave a loop with no tunnels', () => {
    const d = stopDoc();
    const r = reparentOps(d, '', [{ id: 't1', x: 8, y: 8 }, { id: 't2', x: 200, y: 8 }], 'L/f0')!;
    const after = run(d, r.ops);
    valid(after);
    expect(tunnelsOf(after.diagram.nodes[0])).toEqual([]);
    expect(after.diagram.wires).toEqual([]);
    expect(resolveFrame(after.diagram, 'L/f0').wires).toHaveLength(2);
  });

  it('a node dragged into a loop from beside it keeps its wire through a new tunnel', () => {
    const d = newProgram('T');
    d.diagram.nodes.push(
      { id: 'c', kind: 'const', x: 0, y: 0, config: { type: { k: 'f64' }, value: 2 } },
      { id: 'n1', kind: 'num.inc', x: 80, y: 0, config: {} },
      whileLoop('L'),
    );
    d.diagram.wires.push(w('w1', 'c.value', 'n1.x'));
    const r = reparentOps(d, '', [{ id: 'n1', x: 40, y: 40 }], 'L/f0')!;
    const after = run(d, r.ops);
    valid(after);
    expect(after.diagram.wires).toEqual([expect.objectContaining({ from: { node: 'c', port: 'value' }, to: { node: 'L', port: 'tun:t1' } })]);
    expect(resolveFrame(after.diagram, 'L/f0').wires).toEqual([expect.objectContaining({ from: { node: '@in', port: 'tun:t1' }, to: { node: 'n1', port: 'x' } })]);
  });

  it('dragging a node back out of the loop dissolves the tunnels it used', () => {
    const d = newProgram('T');
    d.diagram.nodes.push(
      { id: 'c', kind: 'const', x: 0, y: 0, config: { type: { k: 'f64' }, value: 2 } },
      whileLoop('L', [{ id: 'n1', kind: 'num.inc', x: 40, y: 40, config: {} }], [w('w1', '@in.tun:t1', 'n1.x'), w('w2', 'n1.value', '@out.tun:t2')],
        [{ id: 't1', dir: 'in', mode: 'value' }, { id: 't2', dir: 'out', mode: 'last' }]),
      { id: 'n2', kind: 'num.inc', x: 600, y: 0, config: {} },
    );
    d.diagram.wires.push(w('w1', 'c.value', 'L.tun:t1'), w('w2', 'L.tun:t2', 'n2.x'));
    const r = reparentOps(d, 'L/f0', [{ id: 'n1', x: 100, y: 300 }], '')!;
    const after = run(d, r.ops);
    valid(after);
    expect(tunnelsOf(after.diagram.nodes.find((n) => n.id === 'L')!)).toEqual([]);
    expect(after.diagram.wires).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: { node: 'c', port: 'value' }, to: { node: 'n1', port: 'x' } }),
      expect.objectContaining({ from: { node: 'n1', port: 'value' }, to: { node: 'n2', port: 'x' } }),
    ]));
    expect(after.diagram.wires).toHaveLength(2);
    expect(after.diagram.nodes.find((n) => n.id === 'n1')).toMatchObject({ x: 100, y: 300 });
  });

  it('a node moved out that fed the stop terminal keeps it fed through a tunnel in', () => {
    const d = newProgram('T');
    d.diagram.nodes.push(whileLoop('L', [{ id: 'b', kind: 'const', x: 0, y: 0, config: { type: BOOL, value: true } }], [w('w1', 'b.value', '@out.stop')]));
    const r = reparentOps(d, 'L/f0', [{ id: 'b', x: 0, y: 0 }], '')!;
    const after = run(d, r.ops);
    valid(after);
    expect(after.diagram.wires[0]).toMatchObject({ from: { node: 'b', port: 'value' }, to: { node: 'L', port: 'tun:t1' } });
    expect(resolveFrame(after.diagram, 'L/f0').wires[0]).toMatchObject({ from: { node: '@in', port: 'tun:t1' }, to: { node: '@out', port: 'stop' } });
  });

  it('renames a node whose id is taken in the new frame, and moves across two levels', () => {
    const d = newProgram('T');
    const inner = whileLoop('L2', [{ id: 'n1', kind: 'num.inc', x: 0, y: 0, config: {} }]);
    d.diagram.nodes.push(
      { id: 'c', kind: 'const', x: 0, y: 0, config: { type: { k: 'f64' }, value: 2 } },
      { id: 'n1', kind: 'num.inc', x: 80, y: 0, config: {} },
      whileLoop('L', [inner]),
    );
    d.diagram.wires.push(w('w1', 'c.value', 'n1.x'));
    const r = reparentOps(d, '', [{ id: 'n1', x: 8, y: 8 }], 'L/f0/L2/f0')!;
    const after = run(d, r.ops);
    valid(after);
    const deep = resolveFrame(after.diagram, 'L/f0/L2/f0');
    expect(r.ids.get('n1')).toBe('n2');
    expect(deep.nodes.map((n) => n.id)).toEqual(['n1', 'n2']);
    expect(deep.wires).toEqual([expect.objectContaining({ to: { node: 'n2', port: 'x' } })]);
    expect(tunnelsOf(after.diagram.nodes.find((n) => n.id === 'L')!)).toHaveLength(1);
  });

  it('moves a structure with its contents, keeps wires between moved nodes, and refuses a structure into itself', () => {
    const d = newProgram('T');
    d.diagram.nodes.push(
      { id: 'a', kind: 'num.inc', x: 0, y: 0, config: {} },
      { id: 'b', kind: 'num.inc', x: 80, y: 0, config: {} },
      whileLoop('L', [{ id: 'k', kind: 'num.inc', x: 0, y: 0, config: {} }]),
      whileLoop('M'),
    );
    d.diagram.wires.push(w('w1', 'a.value', 'b.x'));
    const r = reparentOps(d, '', [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 80, y: 0 }, { id: 'L', x: 0, y: 80 }], 'M/f0')!;
    const after = run(d, r.ops);
    valid(after);
    const inM = resolveFrame(after.diagram, 'M/f0');
    expect(inM.nodes.map((n) => n.id)).toEqual(['a', 'b', 'L']);
    expect(inM.wires).toEqual([expect.objectContaining({ from: { node: 'a', port: 'value' }, to: { node: 'b', port: 'x' } })]);
    expect(resolveFrame(after.diagram, 'M/f0/L/f0').nodes.map((n) => n.id)).toEqual(['k']);
    expect(reparentOps(d, '', [{ id: 'L', x: 0, y: 0 }], 'L/f0')).toBeNull();
    expect(reparentOps(d, '', [{ id: 'a', x: 0, y: 0 }], '')).toBeNull();
  });

  it('counts a wire it cannot keep: a node moved into the loop whose count it fed', () => {
    const d = newProgram('T');
    d.diagram.nodes.push(
      { id: 'c', kind: 'const', x: 0, y: 0, config: { type: { k: 'i32' }, value: 3 } },
      { id: 'F', kind: 'loop.for', x: 100, y: 0, w: 300, h: 200, config: { tunnels: [], shifts: [] }, frames: [frame('f0')] },
    );
    d.diagram.wires.push(w('w1', 'c.value', 'F.count'));
    const r = reparentOps(d, '', [{ id: 'c', x: 0, y: 0 }], 'F/f0')!;
    const after = run(d, r.ops);
    valid(after);
    expect(r.dropped).toBe(1);
    expect(after.diagram.wires).toEqual([]);
  });
});

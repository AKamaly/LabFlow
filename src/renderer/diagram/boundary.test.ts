import { describe, expect, it } from 'vitest';
import { applyOp } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import type { DiagramNode, ProgramDoc } from '../../shared/model/types';
import { routeWireAcrossBoundary } from './boundary';

const emptyFrame = (id: string, nodes: DiagramNode[] = []) => ({ id, diagram: { nodes, wires: [], notes: [] } });
const loop = (id: string, nodes: DiagramNode[] = []): DiagramNode =>
  ({ id, kind: 'loop.for', x: 100, y: 0, w: 300, h: 200, config: { tunnels: [], shifts: [] }, frames: [emptyFrame('f0', nodes)] });

function doc(): ProgramDoc {
  const d = newProgram('T');
  d.diagram.nodes.push(
    { id: 'c1', kind: 'const', x: 0, y: 0, config: { type: { k: 'f64' }, value: 1 } },
    loop('n3', [{ id: 'm1', kind: 'num.inc', x: 20, y: 20, config: {} }, loop('n4', [{ id: 'k1', kind: 'num.inc', x: 10, y: 10, config: {} }])]),
  );
  return d;
}

describe('routeWireAcrossBoundary', () => {
  it('a constant into a node inside a for loop gives a tunnel in, an outer connect and an inner connect from @in', () => {
    const ops = routeWireAcrossBoundary(doc(), { frame: '', ref: { node: 'c1', port: 'value' } },
      { frame: 'n3/f0', ref: { node: 'm1', port: 'x' } });
    expect(ops).toHaveLength(3);
    expect(ops[0]).toMatchObject({ op: 'setNodeConfig', frame: '', id: 'n3', config: { tunnels: [{ id: 't1', dir: 'in', mode: 'value' }] } });
    expect(ops[1]).toMatchObject({ op: 'connect', frame: '', wire: { from: { node: 'c1', port: 'value' }, to: { node: 'n3', port: 'tun:t1' } } });
    expect(ops[2]).toMatchObject({ op: 'connect', frame: 'n3/f0', wire: { from: { node: '@in', port: 'tun:t1' }, to: { node: 'm1', port: 'x' } } });
    // The ops apply cleanly in order.
    expect(() => ops.reduce(applyOp, doc())).not.toThrow();
  });

  it('a wire across two nested loops creates two tunnels', () => {
    const ops = routeWireAcrossBoundary(doc(), { frame: '', ref: { node: 'c1', port: 'value' } },
      { frame: 'n3/f0/n4/f0', ref: { node: 'k1', port: 'x' } });
    const tunnels = ops.filter((o) => o.op === 'setNodeConfig');
    expect(tunnels.map((o) => [o.frame, (o as { id: string }).id])).toEqual([['', 'n3'], ['n3/f0', 'n4']]);
    expect(ops.filter((o) => o.op === 'connect')).toHaveLength(3);
    const after = ops.reduce(applyOp, doc());
    const n4 = after.diagram.nodes[1].frames![0].diagram.nodes.find((n) => n.id === 'n4')!;
    expect(n4.frames![0].diagram.wires[0]).toMatchObject({ from: { node: '@in', port: 'tun:t1' }, to: { node: 'k1', port: 'x' } });
  });

  it('a wire from inside a loop out to the top frame creates an out tunnel', () => {
    const ops = routeWireAcrossBoundary(doc(), { frame: 'n3/f0', ref: { node: 'm1', port: 'value' } },
      { frame: '', ref: { node: 'c1', port: 'x' } });
    expect(ops[0]).toMatchObject({ op: 'setNodeConfig', frame: '', id: 'n3', config: { tunnels: [{ id: 't1', dir: 'out', mode: 'last' }] } });
    expect(ops[1]).toMatchObject({ op: 'connect', frame: 'n3/f0', wire: { to: { node: '@out', port: 'tun:t1' } } });
    expect(ops[2]).toMatchObject({ op: 'connect', frame: '', wire: { from: { node: 'n3', port: 'tun:t1' } } });
  });

  it('a wire inside one frame is a single connect', () => {
    const ops = routeWireAcrossBoundary(doc(), { frame: '', ref: { node: 'c1', port: 'value' } }, { frame: '', ref: { node: 'n3', port: 'count' } });
    expect(ops).toEqual([{ op: 'connect', frame: '', wire: { id: 'w1', from: { node: 'c1', port: 'value' }, to: { node: 'n3', port: 'count' } } }]);
  });
});

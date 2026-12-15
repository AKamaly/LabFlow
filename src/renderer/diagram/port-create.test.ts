import { describe, expect, it } from 'vitest';
import { compile } from '../../engine/compile';
import { hostDeps } from '../../engine/host-deps';
import { applyOp, resolveFrame } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import type { EditOp, ProgramDoc } from '../../shared/model/types';
import { newStructure } from './create';
import { canCreate, controlKindFor, createForPortOps, type PortSpot } from './port-create';

const reg = hostDeps().registry;
let seq = 0;
const newId = () => `${++seq}`;
const apply = (d: ProgramDoc, ops: EditOp[]) => ops.reduce(applyOp, d);
const spot = (p: Partial<PortSpot>): PortSpot => ({ frame: '', ref: { node: 'n1', port: 'x' }, dir: 'in', type: { k: 'f64' }, label: 'x', at: { x: 300, y: 100 }, ...p });

function withNode(kind: string, frame = ''): ProgramDoc {
  let d = newProgram('P');
  if (frame) d = apply(d, [{ op: 'addNode', frame: '', node: newStructure('loop.while', 'L', 0, 0) }]);
  return apply(d, [{ op: 'addNode', frame, node: { id: 'n1', kind, x: 200, y: 80, config: {} } }]);
}

describe('controlKindFor', () => {
  it('picks the panel item that shows each type', () => {
    expect(controlKindFor({ k: 'f64' }, 'control')).toBe('numeric');
    expect(controlKindFor({ k: 'i32' }, 'indicator')).toBe('numeric');
    expect(controlKindFor({ k: 'bool' }, 'control')).toBe('toggle');
    expect(controlKindFor({ k: 'bool' }, 'control', true)).toBe('button');
    expect(controlKindFor({ k: 'bool' }, 'indicator')).toBe('led');
    expect(controlKindFor({ k: 'string' }, 'control')).toBe('text');
    expect(controlKindFor({ k: 'path' }, 'control')).toBe('path');
    expect(controlKindFor({ k: 'enum', items: ['a'] }, 'control')).toBe('enum');
    expect(controlKindFor({ k: 'array', of: { k: 'f64' } }, 'indicator')).toBe('array');
    expect(controlKindFor({ k: 'array', of: { k: 'array', of: { k: 'string' } } }, 'indicator')).toBe('table');
    expect(controlKindFor({ k: 'session' }, 'control')).toBeNull();
  });
  it('offers only what fits the direction and a known type', () => {
    expect(canCreate(spot({}), 'constant')).toBe(true);
    expect(canCreate(spot({}), 'indicator')).toBe(false);
    expect(canCreate(spot({ dir: 'out' }), 'indicator')).toBe(true);
    expect(canCreate(spot({ dir: 'out' }), 'control')).toBe(false);
    expect(canCreate(spot({ type: null }), 'constant')).toBe(false);
  });
});

describe('createForPortOps', () => {
  it('Create Constant on an input adds a typed constant to its left and wires it', () => {
    const d = withNode('time.wait');
    const r = createForPortOps(d, spot({ ref: { node: 'n1', port: 'ms' }, label: 'milliseconds' }), 'constant')!;
    const after = apply(d, r.ops);
    expect(after.diagram.nodes[1]).toMatchObject({ kind: 'const', x: 208, y: 88, config: { type: { k: 'f64' } } });
    expect(after.diagram.wires).toEqual([expect.objectContaining({ from: { node: r.node.id, port: 'value' }, to: { node: 'n1', port: 'ms' } })]);
  });

  it('Create Control inside a loop makes a panel item named for the port, with its terminal inside the loop', () => {
    const d = withNode('num.inc', 'L/f0');
    const r = createForPortOps(d, spot({ frame: 'L/f0', type: { k: 'i32' }, label: 'x', at: { x: 40, y: 40 } }), 'control', newId)!;
    const after = apply(d, r.ops);
    expect(after.panel.items[0]).toMatchObject({ kind: 'numeric', role: 'control', label: 'X', type: { k: 'i32' } });
    expect(after.diagram.nodes.map((n) => n.id)).toEqual(['L']);
    const inner = resolveFrame(after.diagram, 'L/f0');
    expect(inner.nodes.find((n) => n.id === r.node.id)).toMatchObject({ kind: 'terminal', x: 16, y: 48 });
    expect(inner.wires).toEqual([expect.objectContaining({ to: { node: 'n1', port: 'x' } })]);
  });

  it('Create Indicator on an output reads it; the program compiles', () => {
    const d = withNode('num.random');
    const r = createForPortOps(d, spot({ ref: { node: 'n1', port: 'value' }, dir: 'out', label: 'random' }), 'indicator', newId)!;
    const after = apply(d, r.ops);
    expect(after.panel.items[0]).toMatchObject({ kind: 'numeric', role: 'indicator', label: 'Random' });
    const c = compile('/p.lfp', (p) => (p === '/p.lfp' ? after : undefined), reg);
    expect(c.ok ? [] : c.errors).toEqual([]);
  });

  it('labels stay unique and a mismatch returns null', () => {
    let d = withNode('num.random');
    const s = spot({ ref: { node: 'n1', port: 'value' }, dir: 'out', label: 'random' });
    d = apply(d, createForPortOps(d, s, 'indicator', newId)!.ops);
    d = apply(d, createForPortOps(d, s, 'indicator', newId)!.ops);
    expect(d.panel.items.map((i) => i.label)).toEqual(['Random', 'Random 2']);
    expect(createForPortOps(d, s, 'constant')).toBeNull();
  });
});

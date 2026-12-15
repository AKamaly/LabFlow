import { describe as suite, expect, it } from 'vitest';
import { NodeRegistry, type NodeDef } from '../../engine/registry';
import type { CompileError } from '../../engine/contracts';
import { describe } from '../../shared/catalog';
import type { Diagram, PanelItem } from '../../shared/model/types';
import { Catalog } from '../store/catalog';
import { flowId, toFlow } from './to-flow';

const noop = () => ({});
const defs: NodeDef[] = [
  { kind: 'arr.sum', title: 'Sum', category: 'Lists', aliases: [], glyph: 'Σ', effects: 'pure', doc: '', evaluate: noop,
    inputs: [{ id: 'arr', label: 'list', type: { arrayOf: { numeric: true } } }],
    outputs: [{ id: 'value', label: 'sum', type: { k: 'f64' } }] },
  { kind: 'num.add', title: 'Add', category: 'Math', aliases: ['+'], glyph: '+', effects: 'pure', doc: '', evaluate: noop,
    inputs: [{ id: 'a', label: 'a', type: { numeric: true } }, { id: 'b', label: 'b', type: { numeric: true } }],
    outputs: [{ id: 'value', label: 'a + b', type: { sameAs: 'a' } }] },
  { kind: 'str.length', title: 'Text Length', category: 'Text', aliases: [], glyph: 'len', effects: 'pure', doc: '', evaluate: noop,
    inputs: [{ id: 'text', label: 'text', type: { k: 'string' } }],
    outputs: [{ id: 'value', label: 'length', type: { k: 'i32' } }] },
];

function catalog(): Catalog {
  const reg = new NodeRegistry();
  defs.forEach((d) => reg.register(d));
  return new Catalog(describe(reg));
}

function diagram(): Diagram {
  return {
    nodes: [
      { id: 'c1', kind: 'const', x: 0, y: 0, config: { type: { k: 'array', of: { k: 'f64' } }, value: [1, 2] } },
      { id: 's1', kind: 'arr.sum', x: 120, y: 0, config: {} },
      { id: 'c2', kind: 'const', x: 0, y: 80, config: { type: { k: 'string' }, value: 'x' } },
      { id: 'a1', kind: 'num.add', x: 240, y: 40, config: {} },
      { id: 'c3', kind: 'const', x: 0, y: 160, config: { type: { k: 'i32' }, value: 2 } },
    ],
    wires: [
      { id: 'w1', from: { node: 'c1', port: 'value' }, to: { node: 's1', port: 'arr' } },
      { id: 'w2', from: { node: 'c2', port: 'value' }, to: { node: 'a1', port: 'a' } },
      { id: 'w3', from: { node: 'c3', port: 'value' }, to: { node: 'a1', port: 'b' } },
    ],
    notes: [],
  };
}

const mismatch: CompileError = { code: 'type-mismatch', program: 'p', frame: '', nodeId: 'a1', wireId: 'w2',
  message: 'Add: input a needs a number, but the wire brings text.' };

suite('toFlow', () => {
  it('a list-of-number wire gets wireClass number and depth 1', () => {
    const { edges } = toFlow(diagram(), '', catalog(), [], new Set());
    expect(edges.find((e) => e.id === 'w1')!.data).toMatchObject({ wireClass: 'number', depth: 1, broken: false, coerced: false });
  });

  it('a wire named in a type-mismatch error is broken', () => {
    const { edges } = toFlow(diagram(), '', catalog(), [mismatch], new Set());
    expect(edges.find((e) => e.id === 'w2')!.data).toMatchObject({ wireClass: 'string', broken: true });
    expect(edges.find((e) => e.id === 'w3')!.data!.broken).toBe(false);
  });

  it('a coerced wire is marked coerced', () => {
    const { edges } = toFlow(diagram(), '', catalog(), [], new Set([flowId('', 'w3')]));
    expect(edges.find((e) => e.id === 'w3')!.data).toMatchObject({ wireClass: 'number', depth: 0, coerced: true });
  });

  it('maps nodes to typed views with port handles', () => {
    const { nodes, edges } = toFlow(diagram(), '', catalog(), [], new Set());
    const sum = nodes.find((n) => n.id === 's1')!;
    expect(sum.type).toBe('lfNode');
    expect(sum.position).toEqual({ x: 120, y: 0 });
    expect(nodes.find((n) => n.id === 'c1')!.type).toBe('lfConst');
    const w1 = edges.find((e) => e.id === 'w1')!;
    expect([w1.source, w1.sourceHandle, w1.target, w1.targetHandle]).toEqual(['c1', 'o:value', 's1', 'i:arr']);
  });

  it('nests structure frames with parentId and inner handles', () => {
    const d: Diagram = {
      nodes: [
        { id: 'c1', kind: 'const', x: 0, y: 0, config: { type: { k: 'f64' }, value: 1 } },
        { id: 'L', kind: 'loop.for', x: 100, y: 0, w: 300, h: 200,
          config: { tunnels: [{ id: 't1', dir: 'in', mode: 'value' }], shifts: [] },
          frames: [{ id: 'f0', diagram: { nodes: [{ id: 'c1', kind: 'num.add', x: 40, y: 40, config: {} }],
            wires: [{ id: 'w1', from: { node: '@in', port: 'tun:t1' }, to: { node: 'c1', port: 'a' } }], notes: [] } }] },
      ],
      wires: [{ id: 'w1', from: { node: 'c1', port: 'value' }, to: { node: 'L', port: 'tun:t1' } }],
      notes: [],
    };
    const { nodes, edges } = toFlow(d, '', catalog(), [], new Set());
    expect(nodes.map((n) => n.id)).toEqual(['c1', 'L', 'L/f0/c1']);
    expect(nodes[2].parentId).toBe('L');
    const inner = edges.find((e) => e.id === 'L/f0/w1')!;
    expect([inner.source, inner.sourceHandle, inner.target]).toEqual(['L', 'ii:tun:t1', 'L/f0/c1']);
    expect(inner.data).toMatchObject({ wireClass: 'number', frame: 'L/f0', wireId: 'w1' });
  });
});

suite('label terminals (I1)', () => {
  it('a label panel item has no terminal on the diagram', () => {
    const items: PanelItem[] = [{ id: 'cap', kind: 'label', role: 'indicator', label: 'Caption', showLabel: true, x: 0, y: 0, w: 120, h: 24,
      type: { k: 'void' }, value: null, props: {} }];
    const d: Diagram = { nodes: [{ id: 't1', kind: 'terminal', x: 0, y: 0, config: { item: 'cap' } }], wires: [], notes: [] };
    expect(toFlow(d, '', new Catalog([]), [], new Set(), { items }).nodes).toEqual([]);
  });
});

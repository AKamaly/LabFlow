import { describe, expect, it } from 'vitest';
import { cleanUpFrame } from './cleanup';
import { node } from '../../shared/model/test-fixtures';
import type { Diagram } from '../../shared/model/types';

function diagram(): { d: Diagram; sizes: Record<string, { w: number; h: number }> } {
  const d: Diagram = {
    nodes: [
      node('a', 'const', 500, 300), node('b', 'const', 10, 10), node('c', 'num.add', 0, 0), node('d', 'num.mul', 3, 3),
      node('e', 'loop.for', 7, 9, { w: 260, h: 180 }), node('f', 'num.inc', 20, 20),
    ],
    wires: [
      { id: 'w1', from: { node: 'a', port: 'value' }, to: { node: 'c', port: 'a' } },
      { id: 'w2', from: { node: 'b', port: 'value' }, to: { node: 'c', port: 'b' } },
      { id: 'w3', from: { node: 'c', port: 'sum' }, to: { node: 'd', port: 'a' } },
      { id: 'w4', from: { node: 'c', port: 'sum' }, to: { node: 'e', port: 'tun:1' } },
      { id: 'w5', from: { node: 'd', port: 'product' }, to: { node: 'f', port: 'value' } },
    ],
    notes: [],
  };
  return { d, sizes: { a: { w: 40, h: 24 }, b: { w: 40, h: 24 }, c: { w: 96, h: 56 }, d: { w: 96, h: 56 }, f: { w: 96, h: 40 } } };
}

describe('cleanUpFrame', () => {
  it('leaves no overlap and every wire goes left to right', () => {
    const { d, sizes } = diagram();
    const out = cleanUpFrame(d, sizes);
    const size = (id: string) => sizes[id] ?? { w: 260, h: 180 };
    const pos = new Map(out.map((o) => [o.id, o]));
    expect(out).toHaveLength(6);
    for (const o of out) { expect(o.x % 8).toBe(0); expect(o.y % 8).toBe(0); }
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j], sa = size(a.id), sb = size(b.id);
      const overlap = a.x < b.x + sb.w && b.x < a.x + sa.w && a.y < b.y + sb.h && b.y < a.y + sa.h;
      expect(overlap, `${a.id} vs ${b.id}`).toBe(false);
    }
    for (const w of d.wires) {
      const f = pos.get(w.from.node)!, t = pos.get(w.to.node)!;
      expect(f.x + size(w.from.node).w).toBeLessThanOrEqual(t.x);
    }
  });
  it('keeps the top-left of the old bounding box and handles an empty frame', () => {
    const { d, sizes } = diagram();
    const out = cleanUpFrame(d, sizes);
    expect(Math.min(...out.map((o) => o.x))).toBe(0);
    expect(cleanUpFrame({ nodes: [], wires: [], notes: [] }, {})).toEqual([]);
  });
  it('ignores wires to implicit frame nodes', () => {
    const d: Diagram = { nodes: [node('a', 'num.inc')], wires: [{ id: 'w', from: { node: '@in', port: 'i' }, to: { node: 'a', port: 'value' } }], notes: [] };
    expect(cleanUpFrame(d, {})).toHaveLength(1);
  });
});

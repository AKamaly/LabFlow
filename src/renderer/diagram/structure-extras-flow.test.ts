// the extra structures draw as structures, and disable frames show their condition.
import { describe, expect, it } from 'vitest';
import { Catalog } from '../store/catalog';
import { newExtraStructure } from './structure-extras';
import { toFlow } from './to-flow';

describe('extra structures in the diagram', () => {
  it('draws a timed loop and a conditional disable as structures', () => {
    const d = { nodes: [newExtraStructure('loop.timed', 't', 0, 0), newExtraStructure('disable.cond', 'c', 400, 0)], wires: [], notes: [] };
    const { nodes } = toFlow(d, '', new Catalog([]), [], new Set());
    const t = nodes.find((n) => n.id.endsWith('t'))!;
    const c = nodes.find((n) => n.id.endsWith('c'))!;
    expect(t.type).toBe('lfStructure');
    expect(c.type).toBe('lfStructure');
    expect((c.data as { frames: { label: string }[] }).frames.map((f) => f.label)).toEqual(['TARGET == "mac"', 'Default']);
  });
});

describe('In Place Element border pairs (shell integration 3)', () => {
  it('lists each pair with the container and element wire classes', async () => {
    const { inplacePairViews } = await import('./structure-extras');
    const n = { ...newExtraStructure('inplace', 'ip', 0, 0), config: { pairs: [
      { id: 'p1', kind: 'index' }, { id: 'p2', kind: 'field', name: 'gain' }, { id: 'p3', kind: 'attr', name: 'unit', type: { k: 'string' } }, { id: 7, kind: 'index' },
    ], tunnels: [] } };
    const types: Record<string, unknown> = {
      p1: { k: 'array', of: { k: 'bool' } },
      p2: { k: 'record', fields: [{ name: 'gain', type: { k: 'f64' } }] },
    };
    expect(inplacePairViews(n, (p) => types[p] as never)).toEqual([
      { id: 'p1', kind: 'index', label: '[i]', containerClass: 'bool', elementClass: 'bool' },
      { id: 'p2', kind: 'field', name: 'gain', label: '.gain', containerClass: 'record', elementClass: 'number' },
      { id: 'p3', kind: 'attr', name: 'unit', label: '@unit', containerClass: 'other', elementClass: 'string' },
    ]);
    const { nodes } = toFlow({ nodes: [n], wires: [], notes: [] }, '', new Catalog([]), [], new Set());
    expect((nodes[0].data as { pairs?: { id: string }[] }).pairs?.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
  });
});

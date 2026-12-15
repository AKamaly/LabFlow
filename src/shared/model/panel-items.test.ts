// Lists, containers, decorations and panel resize in saved files: new kinds and fields round-trip, and files written
// before them open unchanged.
import { describe, expect, it } from 'vitest';
import { applyOp } from './apply';
import { diffPrograms } from './diff';
import { mergePrograms } from './merge';
import { newProgram, parseProgram, serializeProgram } from './schema';
import type { PanelItem, ProgramDoc } from './types';

const item = (id: string, kind: PanelItem['kind'], type: PanelItem['type'], value: unknown, props: Record<string, unknown>): PanelItem =>
  ({ id, kind, role: 'control', label: id, showLabel: true, x: 8, y: 8, w: 160, h: 96, type, value, props });

function sample(): ProgramDoc {
  const doc = newProgram('Lists');
  doc.panel.items = [
    item('tab', 'tab', { k: 'enum', items: ['Setup', 'Run'] }, 1, { items: ['Setup', 'Run'] }),
    item('num', 'numeric', { k: 'f64' }, 2.5, { parent: 'tab', page: 1, anchorX: 'right', z: 3 }),
    item('ring', 'ring', { k: 'i32' }, 20, { items: ['a', 'b'], values: [10, 20], style: 'menu' }),
    item('lb', 'listbox', { k: 'array', of: { k: 'i32' } }, [0, 2], { items: ['x', 'y', 'z'], multi: true }),
    item('mc', 'multicolumnListbox', { k: 'i32' }, 1, { items: [['a', '1'], ['b', '2']], headers: ['N', 'V'], showHeader: true }),
    item('tree', 'tree', { k: 'string' }, 'A/B', { items: ['A', 'A/B'], scaleWithPane: true }),
    item('box', 'label', { k: 'void' }, undefined, { shape: 'roundRect', z: -1 }),
  ];
  doc.diagram.nodes = doc.panel.items.map((p) => ({ id: `t-${p.id}`, kind: 'terminal', x: 0, y: 0, config: { item: p.id } }));
  return doc;
}

describe('panel items in saved files', () => {
  it('round-trips the new kinds, their props and the panel resize mode', () => {
    const doc = applyOp(sample(), { op: 'setMeta', panelResize: 'anchor' });
    const text = serializeProgram(doc);
    const back = parseProgram(text);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.doc.panel.resize).toBe('anchor');
    expect(back.doc.panel.items).toEqual(doc.panel.items);
    expect(serializeProgram(back.doc)).toBe(text);
  });

  it('opens a file written before panel resize without adding the field', () => {
    const doc = sample();
    const text = serializeProgram(doc);
    expect(text).not.toContain('"resize"');
    const back = parseProgram(text);
    expect(back.ok && back.doc.panel.resize).toBeUndefined();
    // Back to 'none' removes the field again.
    const reset = applyOp(applyOp(doc, { op: 'setMeta', panelResize: 'scale' }), { op: 'setMeta', panelResize: 'none' });
    expect(serializeProgram(reset)).toBe(text);
  });

  it('refuses an unknown resize mode', () => {
    const o = JSON.parse(serializeProgram(sample()));
    o.panel.resize = 'stretchy';
    expect(parseProgram(JSON.stringify(o)).ok).toBe(false);
  });

  it('diffs and merges the resize mode and page moves', () => {
    const base = sample();
    const ours = applyOp(base, { op: 'setMeta', panelResize: 'scale' });
    const theirs = applyOp(base, { op: 'updatePanelItem', id: 'num', patch: { props: { anchorX: 'right', z: 3 } } });
    expect(diffPrograms(base, ours).meta).toEqual([{ path: 'panel.resize', before: 'none', after: 'scale' }]);
    const m = mergePrograms(base, ours, theirs);
    expect(m.conflicts).toEqual([]);
    expect(m.doc.panel.resize).toBe('scale');
    expect(m.doc.panel.items.find((p) => p.id === 'num')!.props).toEqual({ anchorX: 'right', z: 3 });
  });
});

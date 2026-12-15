import { describe, expect, it } from 'vitest';
import { CONTROL_ENTRIES } from '../palette/catalog';
import type { CatalogEntry } from '../palette/search';
import { controlPaletteGroups, nodePaletteGroups } from './palette-order';

const node = (id: string, title: string, category: string): CatalogEntry => ({ id, title, aliases: [], category, kind: 'node' });

describe('Classic palette order', () => {
  it('puts structures first, then lists, records, math, logic, text, compare, and unknown categories after', () => {
    const groups = nodePaletteGroups([
      node('str.concat', 'Concatenate', 'Text'), node('num.add', 'Add', 'Math'), node('x.y', 'Thing', 'Zeta'),
      node('arr.build', 'Build List', 'Lists'), node('cmp.gt', 'Greater', 'Compare'), node('bool.and', 'And', 'Logic'),
      node('rec.bundle', 'Bundle', 'Records'), { id: 'sub:a.lfp', title: 'a', aliases: [], category: 'Subprograms', kind: 'sub' },
    ]);
    expect(groups.map((g) => g.name)).toEqual(['Structures', 'Lists', 'Records', 'Math', 'Logic', 'Text', 'Compare', 'Files',
      'Errors', 'Zeta', 'Subprograms']);
    expect(groups[0].items.map((i) => i.title)).toEqual(['For Loop', 'While Loop', 'Case', 'Event Structure', 'Sequence']);
    expect(groups.find((g) => g.name === 'Math')!.items.map((i) => i.title)).toEqual(['Number Constant', 'Integer Constant', 'Add']);
  });

  it('groups controls by kind, controls before indicators, and drops empty groups', () => {
    const groups = controlPaletteGroups(CONTROL_ENTRIES);
    expect(groups.map((g) => g.name)).toEqual(['Numbers', 'Switches and Lights', 'Text and Paths', 'Lists and Records', 'Tables',
      'Charts and Graphs', 'Menus', 'Containers', 'Instruments', 'Decorations']);
    expect(groups[0].items.map((i) => i.title)).toEqual(['Numeric Control', 'Numeric Indicator', 'Slider', 'Vertical Slider',
      'Progress Bar', 'Tank', 'Knob', 'Gauge']);
    expect(groups.find((g) => g.name === 'Containers')!.items.map((i) => i.title)).toEqual(['Tab Control']);
    // Variants of one kind are separate entries with their own ids.
    expect(new Set(groups.flatMap((g) => g.items.map((i) => i.id))).size).toBe(CONTROL_ENTRIES.length);
    expect(groups.flatMap((g) => g.items)).toHaveLength(CONTROL_ENTRIES.length);
  });
});

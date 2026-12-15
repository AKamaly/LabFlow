import { describe, expect, it } from 'vitest';
import type { PanelItem } from '../../shared/model/types';
import { panelItemDefaults } from './defaults';
import { fieldValue, panelItemFields, propPatch } from './item-fields';

const make = (kind: PanelItem['kind'], role: 'control' | 'indicator' = 'control', variant?: string): PanelItem =>
  ({ ...panelItemDefaults(kind, role, variant), id: 'x', kind, label: 'x', x: 0, y: 0 });

describe('Inspector fields for panel items', () => {
  it('lists the kind props, then the other props, then layout, never the page bookkeeping', () => {
    const p = { ...make('listbox'), props: { items: ['a'], parent: 't', page: 1, tooltip: 'hi' } };
    expect(panelItemFields(p).map((f) => f.key)).toEqual(['items', 'multi', 'tooltip', 'anchorX', 'anchorY', 'scaleWithPane', 'z']);
    expect(panelItemFields(make('label', 'indicator', 'rect')).find((f) => f.key === 'shape')?.options).toContain('roundRect');
  });

  it('keeps an enum or tab control type in step with its captions', () => {
    const tab = { ...make('tab'), value: 1 };
    expect(propPatch(tab, 'items', ['Only'])).toMatchObject({ type: { k: 'enum', items: ['Only'] }, value: 0, props: { items: ['Only'] } });
    expect(propPatch(tab, 'items', ['A', 'B', 'C']).value).toBeUndefined();
  });

  it('switches a listbox or tree between one and several selected', () => {
    expect(propPatch(make('listbox'), 'multi', true)).toMatchObject({ type: { k: 'array', of: { k: 'i32' } }, value: [] });
    expect(propPatch(make('tree'), 'multi', true)).toMatchObject({ type: { k: 'array', of: { k: 'string' } }, value: [] });
    expect(propPatch(make('listbox', 'control', 'multi'), 'multi', false)).toMatchObject({ type: { k: 'i32' }, value: 0 });
  });

  it('edits multicolumn rows as lines of cells', () => {
    const mc = make('multicolumnListbox');
    expect(fieldValue({ ...mc, props: { ...mc.props, items: [['a', 'b']] } }, 'items')).toEqual(['a | b']);
    expect(propPatch(mc, 'items', ['PSU | 5 V', 'DMM|ok']).props!['items']).toEqual([['PSU', '5 V'], ['DMM', 'ok']]);
  });

  it('keeps one number per ring caption', () => {
    const ring = { ...make('ring'), props: { items: ['a', 'b', 'c'], values: [10, 20, 30] } };
    expect(propPatch(ring, 'items', ['a', 'b', 'c', 'd']).props!['values']).toEqual([10, 20, 30, 31]);
    expect(propPatch(ring, 'items', ['a']).props!['values']).toEqual([10]);
    expect(propPatch(ring, 'values', ['5', 'x', '7']).props!['values']).toEqual([5, 1, 7]);
    expect(fieldValue(ring, 'values')).toEqual(['10', '20', '30']);
  });
});

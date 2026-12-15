import { describe, expect, it } from 'vitest';
import type { PanelItem } from '../../../shared/model/types';
import { dialValue } from './GaugeControl';
import {
  choicesOf, isMulti, pageIndex, pickRows, ringIndexOf, ringValueAt, selectedRows, selectedTags, treeRows, visibleTreeRows,
} from './lists';

const item = (kind: PanelItem['kind'], type: PanelItem['type'], props: Record<string, unknown>): PanelItem =>
  ({ id: 'x', kind, role: 'control', label: 'x', showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value: 0, props });

describe('ring', () => {
  const ring = item('ring', { k: 'i32' }, { items: ['Low', 'Mid', 'High'], values: [10, 20, 30] });
  it('maps captions to their numbers and back', () => {
    expect([0, 1, 2].map((i) => ringValueAt(ring, i))).toEqual([10, 20, 30]);
    expect(ringIndexOf(ring, 20)).toBe(1);
    expect(ringIndexOf(ring, 25)).toBe(-1);
  });
  it('numbers captions by position when values are missing', () => {
    const plain = item('ring', { k: 'i32' }, { items: ['a', 'b', 'c'], values: [5] });
    expect([0, 1, 2].map((i) => ringValueAt(plain, i))).toEqual([5, 1, 2]);
    expect(ringIndexOf(plain, 2)).toBe(2);
  });
});

describe('listbox selection', () => {
  it('reads one row or several', () => {
    expect(selectedRows(2, false)).toEqual([2]);
    expect(selectedRows(-1, false)).toEqual([]);
    expect(selectedRows([0, 3, 'x'], true)).toEqual([0, 3]);
    expect(isMulti(item('listbox', { k: 'array', of: { k: 'i32' } }, {}))).toBe(true);
  });
  it('picks, toggles and extends rows', () => {
    expect(pickRows([1], 3, false)).toEqual([3]);
    expect(pickRows([1], 3, true)).toEqual([3]);
    expect(pickRows([1], 3, true, { toggle: true })).toEqual([1, 3]);
    expect(pickRows([1, 3], 1, true, { toggle: true })).toEqual([3]);
    expect(pickRows([4], 1, true, { range: true }, 4)).toEqual([1, 2, 3, 4]);
  });
});

describe('tree', () => {
  it('builds rows from paths, adding missing parents', () => {
    const rows = treeRows(['Bench/PSU', 'Bench/DMM', 'Rack', 'Bench/PSU/Out 1']);
    expect(rows.map((r) => [r.tag, r.text, r.depth, r.hasChildren])).toEqual([
      ['Bench', 'Bench', 0, true], ['Bench/PSU', 'PSU', 1, true], ['Bench/PSU/Out 1', 'Out 1', 2, false],
      ['Bench/DMM', 'DMM', 1, false], ['Rack', 'Rack', 0, false],
    ]);
    expect(visibleTreeRows(rows, new Set(['Bench/PSU'])).map((r) => r.tag)).toEqual(['Bench', 'Bench/PSU', 'Bench/DMM', 'Rack']);
    expect(visibleTreeRows(rows, new Set(['Bench'])).map((r) => r.tag)).toEqual(['Bench', 'Rack']);
  });
  it('reads one tag or several', () => {
    expect(selectedTags('Bench', false)).toEqual(['Bench']);
    expect(selectedTags('', false)).toEqual([]);
    expect(selectedTags(['a', 2], true)).toEqual(['a']);
  });
});

describe('tab control', () => {
  it('shows a page inside the range and takes captions from props or the enum', () => {
    expect(pageIndex(5, 3)).toBe(2);
    expect(pageIndex(-1, 3)).toBe(0);
    expect(pageIndex('x', 3)).toBe(0);
    expect(choicesOf(item('tab', { k: 'enum', items: ['A', 'B'] }, {}))).toEqual(['A', 'B']);
    expect(choicesOf(item('tab', { k: 'enum', items: ['A', 'B'] }, { items: ['P', 'Q', 'R'] }))).toEqual(['P', 'Q', 'R']);
  });
});

describe('knob', () => {
  it('turns a pointer angle into a value along the dial', () => {
    expect(dialValue(Math.PI * 0.8, 0, 100)).toBeCloseTo(0);
    expect(dialValue(Math.PI * 1.5, 0, 100)).toBeCloseTo(50);
    expect(dialValue(Math.PI * 0.2, 0, 100)).toBeCloseTo(100);
    // The gap at the bottom snaps to the nearer end.
    expect(dialValue(Math.PI * 0.45, 0, 100)).toBe(100);
    expect(dialValue(Math.PI * 0.55, 0, 100)).toBe(0);
  });
});

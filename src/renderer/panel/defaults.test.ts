import { describe, expect, it } from 'vitest';
import { isAssignable, typeOfValueForTest } from './test-helpers';
import type { ControlKind } from '../../shared/model/types';
import { CONTROL_KINDS, CONTROL_VARIANTS, panelItemDefaults } from './defaults';

describe('panelItemDefaults', () => {
  it('returns a value assignable to its type for every kind', () => {
    for (const kind of CONTROL_KINDS) {
      const d = panelItemDefaults(kind, 'control');
      expect(typeOfValueForTest(d.value, d.type), kind).toBe(true);
      expect(d.w, kind).toBeGreaterThan(0);
      expect(d.h, kind).toBeGreaterThan(0);
      expect(d.w % 8, `${kind} width on grid`).toBe(0);
    }
  });

  it('gives the documented numeric and chart defaults', () => {
    expect(panelItemDefaults('numeric', 'control')).toMatchObject({
      w: 96, h: 28, type: { k: 'f64' }, value: 0, props: { format: '%.3f', unit: '' },
    });
    const chart = panelItemDefaults('chart', 'indicator');
    expect(chart.w).toBe(360);
    expect(chart.h).toBe(200);
    expect(chart.props['history']).toBe(1024);
    expect(chart.type).toEqual({ k: 'f64' });
  });

  it('refuses a button indicator', () => {
    expect(() => panelItemDefaults('button', 'indicator')).toThrow('A button can only be a control');
    expect(panelItemDefaults('button', 'control').props['mechanical']).toBe('latch');
  });

  it('keeps isAssignable available to the helper', () => {
    expect(isAssignable({ k: 'f64' }, { k: 'f64' })).toBe('exact');
  });
});

describe('list, container and decoration defaults', () => {
  it('gives each new kind its value type', () => {
    expect(panelItemDefaults('tab', 'control')).toMatchObject({ type: { k: 'enum', items: ['Page 1', 'Page 2'] }, value: 0, showLabel: false });
    expect(panelItemDefaults('ring', 'control')).toMatchObject({ type: { k: 'i32' }, props: { values: [0, 1, 2] } });
    expect(panelItemDefaults('listbox', 'control').type).toEqual({ k: 'i32' });
    expect(panelItemDefaults('multicolumnListbox', 'indicator').props).toMatchObject({ headers: ['Column 1', 'Column 2'], showHeader: true });
    expect(panelItemDefaults('tree', 'control')).toMatchObject({ type: { k: 'string' }, value: '' });
  });

  it('applies palette variants over the kind defaults', () => {
    for (const [variant, kinds] of Object.entries(CONTROL_VARIANTS)) {
      for (const kind of Object.keys(kinds) as ControlKind[]) {
        const d = panelItemDefaults(kind, kind === 'label' || variant === 'fill' || variant === 'tank' ? 'indicator' : 'control', variant);
        expect(typeOfValueForTest(d.value, d.type), `${kind}:${variant}`).toBe(true);
        expect(d.w % 8, `${kind}:${variant} width on grid`).toBe(0);
      }
    }
    expect(panelItemDefaults('slider', 'control', 'vertical')).toMatchObject({ w: 56, h: 200, props: { orientation: 'vertical', min: 0, max: 100 } });
    expect(panelItemDefaults('listbox', 'control', 'multi')).toMatchObject({ type: { k: 'array', of: { k: 'i32' } }, value: [] });
    expect(panelItemDefaults('label', 'indicator', 'rect')).toMatchObject({ showLabel: false, props: { shape: 'rect', z: -1 } });
    expect(panelItemDefaults('numeric', 'control', 'rect')).toEqual(panelItemDefaults('numeric', 'control'));   // not a numeric variant
  });

  it('does not share default arrays between items', () => {
    const a = panelItemDefaults('ring', 'control');
    (a.props['items'] as string[]).push('extra');
    expect(panelItemDefaults('ring', 'control').props['items']).toHaveLength(3);
  });
});

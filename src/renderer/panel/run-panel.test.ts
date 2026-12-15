import { describe, expect, it } from 'vitest';
import type { PanelItem } from '../../shared/model/types';
import { applyPanelAction, applyPanelProp, effectiveItem, runAttrs, uiEventFor } from './run-panel';

const item = (id: string, kind: PanelItem['kind'], extra: Partial<PanelItem> = {}): PanelItem => ({
  id, kind, role: 'control', label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type: { k: 'f64' }, value: 0, props: {}, ...extra,
});

describe('panel during a run', () => {
  it('folds panelProp events into overrides and draws the item with them', () => {
    let s = applyPanelProp({}, { itemId: 'mode', prop: 'items', value: ['A', 'B'] });
    s = applyPanelProp(s, { itemId: 'mode', prop: 'label', value: 'Mode now' });
    s = applyPanelProp(s, { itemId: 'mode', prop: 'value', value: 1 });          // values travel as indicator updates
    s = applyPanelProp(s, { itemId: 'panel', prop: 'title', value: 'x' });       // program properties are the shell's
    expect(s).toEqual({ mode: { items: ['A', 'B'], label: 'Mode now' } });
    const shown = effectiveItem(item('mode', 'enum', { type: { k: 'enum', items: ['Off'] } }), s['mode']);
    expect(shown.type).toEqual({ k: 'enum', items: ['A', 'B'] });
    expect(shown.label).toBe('Mode now');
    expect(runAttrs({ visible: false, disabled: true, tone: 'bad' })).toEqual({ 'data-hidden': 'true', 'data-disabled': 'true', 'data-tone': 'bad' });
    expect(runAttrs({ tone: 'default' })).toEqual({});
  });

  it('sends only registered events, and a latch press once', () => {
    const regs = [{ itemId: 'go', type: 'valueChange' as const }, { itemId: 'panel', type: 'keyDown' as const }];
    const go = item('go', 'button', { type: { k: 'bool' }, props: { mechanical: 'latch' } });
    expect(uiEventFor(regs, go, 'valueChange', { old: false, new: true })).toEqual({ itemId: 'go', type: 'valueChange', old: false, new: true });
    expect(uiEventFor(regs, go, 'valueChange', { old: true, new: false })).toBeNull();
    expect(uiEventFor(regs, go, 'mouseDown')).toBeNull();
    expect(uiEventFor(regs, 'panel', 'keyDown', { key: 'q' })).toEqual({ itemId: 'panel', type: 'keyDown', key: 'q' });
    expect(uiEventFor(undefined, go, 'valueChange', { new: true })).toBeNull();
  });

  it('clearChart bumps the chart\'s counter', () => {
    expect(applyPanelAction(applyPanelAction({}, { itemId: 'c', action: 'clearChart' }), { itemId: 'c', action: 'clearChart' })).toEqual({ c: 2 });
    expect(applyPanelAction({}, { itemId: 'c', action: 'focus' })).toEqual({});
  });
});

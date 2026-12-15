// Chart properties a program sets during a run fold into the item the panel draws.
import { describe, expect, it } from 'vitest';
import type { PanelItem } from '../../shared/model/types';
import { applyPanelProp, effectiveItem } from './run-panel';

const graph: PanelItem = { id: 'g', kind: 'graph', role: 'indicator', label: 'G', showLabel: true, x: 0, y: 0, w: 300, h: 200,
  type: { k: 'array', of: { k: 'f64' } }, value: [], props: { yAxis: { label: 'V' }, plots: [{ color: 'red' }] } };

describe('chart properties during a run', () => {
  it('folds axis, plot name and cursor sets into the item, the latest set last', () => {
    let s = applyPanelProp({}, { itemId: 'g', prop: 'yMax', value: 5 });
    s = applyPanelProp(s, { itemId: 'g', prop: 'yAuto', value: false });
    s = applyPanelProp(s, { itemId: 'g', prop: 'plotNames', value: ['Vout'] });
    s = applyPanelProp(s, { itemId: 'g', prop: 'cursors', value: [{ x: 1, y: 0 }] });
    s = applyPanelProp(s, { itemId: 'g', prop: 'yAuto', value: true });   // autoscale back on after the max
    const p = effectiveItem(graph, s['g']).props;
    expect(p['yAxis']).toEqual({ label: 'V', max: 5, auto: true });
    expect(p['plots']).toEqual([{ color: 'red', name: 'Vout' }]);
    expect(p['cursors']).toEqual([{ x: 1, y: 0 }]);
    expect(graph.props['yAxis']).toEqual({ label: 'V' });   // the saved item is untouched
  });
  it('keeps the other overrides working beside chart ones', () => {
    const s = applyPanelProp(applyPanelProp({}, { itemId: 'g', prop: 'label', value: 'Live' }), { itemId: 'g', prop: 'xLog', value: true });
    const it2 = effectiveItem(graph, s['g']);
    expect(it2.label).toBe('Live');
    expect(it2.props['xAxis']).toEqual({ log: true });
  });
});

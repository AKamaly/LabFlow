import { describe, expect, it } from 'vitest';
import {
  CHART_PROP_NAMES, applyChartProp, axisOf, chartPropGet, chartPropNormalise, chartPropOut, chartPropProblem, chartPropType, cursorsOf,
  historyOf, isAppendingChart, isChartKind, plotsOf,
} from './charts';

describe('chart settings in props', () => {
  it('fills axis defaults, so items saved before the settings load unchanged', () => {
    expect(axisOf({}, 'yAxis')).toEqual({ auto: true, min: 0, max: 10, log: false, label: '', unit: '', grid: true });
    expect(axisOf({ yAxis: { auto: false, min: -1, label: 'V', bogus: 1 } }, 'yAxis')).toMatchObject({ auto: false, min: -1, max: 10, label: 'V' });
    expect(historyOf({})).toBe(1024);
    expect(historyOf({ history: 5e9 })).toBe(1_000_000);
    expect(historyOf({ history: 5e9 }, 'intensityChart')).toBe(10_000);
    expect(plotsOf({ plots: [{ name: 'A', color: '' }, 'junk'] })).toEqual([{ name: 'A' }, {}]);
    expect(cursorsOf({ cursors: [{ x: 1 }, 2, { y: 3 }] })).toEqual([{ x: 1 }, { x: 2 }]);
  });
  it('knows which kinds append', () => {
    expect(isAppendingChart('chart')).toBe(true);
    expect(isAppendingChart('intensityChart')).toBe(true);
    expect(isAppendingChart('graph')).toBe(false);
    expect(isChartKind('digitalGraph')).toBe(true);
    expect(isChartKind('numeric')).toBe(false);
  });
});

describe('chart property node properties', () => {
  it('types every property', () => {
    for (const n of CHART_PROP_NAMES) expect(chartPropType(n)).toBeTruthy();
    expect(chartPropType('xMin')).toEqual({ k: 'f64' });
    expect(chartPropType('yAuto')).toEqual({ k: 'bool' });
    expect(chartPropType('xLabel')).toEqual({ k: 'string' });
    expect(chartPropType('updateMode')).toEqual({ k: 'enum', items: ['strip', 'scope', 'sweep'] });
  });
  it('says which kinds have which properties', () => {
    expect(chartPropProblem('zMin', 'graph')).toMatch(/intensity/);
    expect(chartPropProblem('zMin', 'intensityGraph')).toBeNull();
    expect(chartPropProblem('updateMode', 'graph')).toMatch(/chart/);
    expect(chartPropProblem('cursors', 'intensityChart')).toMatch(/cursors/);
    expect(chartPropProblem('xMin', 'numeric')).toMatch(/charts and graphs/);
  });
  it('reads the saved settings', () => {
    const p = { xAxis: { min: 2, auto: false }, plots: [{ name: 'Vout' }], updateMode: 'sweep', cursors: [{ x: 1 }] };
    expect(chartPropGet(p, 'xMin')).toBe(2);
    expect(chartPropGet(p, 'xAuto')).toBe(false);
    expect(chartPropGet(p, 'yAuto')).toBe(true);
    expect(chartPropGet(p, 'plotNames')).toEqual(['Vout']);
    expect(chartPropGet(p, 'updateMode')).toBe(2);
    expect(chartPropGet(p, 'cursors')).toEqual([{ x: 1, y: 0 }]);
  });
  it('checks set values and gives update mode back as its index', () => {
    expect(chartPropNormalise('yMax', '5')).toBe(5);
    expect(() => chartPropNormalise('yMax', 'abc', 'Graph')).toThrow(/Graph: yMax/);
    expect(chartPropNormalise('updateMode', 1)).toBe('scope');
    expect(chartPropNormalise('updateMode', 'sweep')).toBe('sweep');
    expect(() => chartPropNormalise('updateMode', 'zigzag')).toThrow(/strip, scope, sweep/);
    expect(chartPropNormalise('cursors', [{ x: 1, y: 2 }, 3])).toEqual([{ x: 1, y: 2 }, { x: 3, y: 0 }]);
    expect(() => chartPropNormalise('cursors', [{ y: 1 }])).toThrow(/finite x/);
    expect(chartPropOut('updateMode', 'scope')).toBe(1);
  });
  it('applies a set: a min or max turns that axis autoscale off; plot names keep colours', () => {
    const p = applyChartProp({ yAxis: { label: 'V' } }, 'yMin', -2);
    expect(p['yAxis']).toEqual({ label: 'V', min: -2, auto: false });
    const q = applyChartProp({ plots: [{ color: 'red' }] }, 'plotNames', ['A', 'B']);
    expect(q['plots']).toEqual([{ color: 'red', name: 'A' }, { name: 'B' }]);
    expect(applyChartProp({}, 'xLog', true)['xAxis']).toEqual({ log: true });
    expect(applyChartProp({}, 'cursors', [{ x: 1, y: 0 }])['cursors']).toEqual([{ x: 1, y: 0 }]);
  });
});

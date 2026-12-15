// Charts and graphs: the item kinds, their optional settings in PanelItem.props, and the chart properties a
// property node reads and writes. Pure, shared by the engine (panel.prop) and the renderer (src/renderer/charts).
//
// Settings live in props, all optional, so files saved before them load unchanged:
// - xAxis, yAxis (and zAxis, the colour scale of intensity kinds): { auto, min, max, log, label, unit, grid }.
// - plots: [{ name, color }] per plot, in data order. A missing colour takes the theme palette.
// - legend: false hides the plot legend (or the colour scale).
// - history (chart, intensityChart): points (columns) kept. updateMode (chart): strip, scope or sweep.
// - cursors: [{ x }] shows draggable cursors at those x positions. Absent or empty: no cursors.
// - colormap (intensity kinds): viridis, gray or heat. bits (digitalGraph): lines read from each integer sample.
import type { DataType } from './types/datatype';

export const CHART_KINDS = ['chart', 'graph', 'xyGraph', 'intensityGraph', 'intensityChart', 'digitalGraph'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export function isChartKind(kind: string): kind is ChartKind {
  return (CHART_KINDS as readonly string[]).includes(kind);
}

/** Kinds that keep a history and append each write (the engine batches their writes instead of keeping the last). */
export function isAppendingChart(kind: string): boolean {
  return kind === 'chart' || kind === 'intensityChart';
}

export const isIntensityKind = (kind: string): boolean => kind === 'intensityGraph' || kind === 'intensityChart';

export interface AxisProps { auto?: boolean; min?: number; max?: number; log?: boolean; label?: string; unit?: string; grid?: boolean }
export interface Axis { auto: boolean; min: number; max: number; log: boolean; label: string; unit: string; grid: boolean }
export interface PlotProps { name?: string; color?: string }
export interface CursorProps { x: number; y?: number }
export const UPDATE_MODES = ['strip', 'scope', 'sweep'] as const;
export type UpdateMode = (typeof UPDATE_MODES)[number];
export const COLORMAPS = ['viridis', 'gray', 'heat'] as const;
export type ColorMapName = (typeof COLORMAPS)[number];
export type AxisKey = 'xAxis' | 'yAxis' | 'zAxis';

export const DEFAULT_HISTORY = 1024;
/** The most points (or intensity columns) a chart keeps, whatever its history says. */
export const MAX_HISTORY = 1_000_000;
export const MAX_INTENSITY_HISTORY = 10_000;

const AXIS_DEFAULTS: Record<AxisKey, Axis> = {
  xAxis: { auto: true, min: 0, max: 10, log: false, label: '', unit: '', grid: true },
  yAxis: { auto: true, min: 0, max: 10, log: false, label: '', unit: '', grid: true },
  zAxis: { auto: true, min: 0, max: 100, log: false, label: '', unit: '', grid: false },
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** An axis's settings with defaults filled in. */
export function axisOf(props: Record<string, unknown>, key: AxisKey): Axis {
  const a = obj(props[key]);
  const d = AXIS_DEFAULTS[key];
  return {
    auto: typeof a['auto'] === 'boolean' ? a['auto'] : d.auto,
    min: finite(a['min']) ? a['min'] : d.min,
    max: finite(a['max']) ? a['max'] : d.max,
    log: typeof a['log'] === 'boolean' ? a['log'] : d.log,
    label: typeof a['label'] === 'string' ? a['label'] : d.label,
    unit: typeof a['unit'] === 'string' ? a['unit'] : d.unit,
    grid: typeof a['grid'] === 'boolean' ? a['grid'] : d.grid,
  };
}

export function plotsOf(props: Record<string, unknown>): PlotProps[] {
  const p = props['plots'];
  if (!Array.isArray(p)) return [];
  return p.map((x) => {
    const o = obj(x);
    return { ...(typeof o['name'] === 'string' ? { name: o['name'] } : {}), ...(typeof o['color'] === 'string' && o['color'] ? { color: o['color'] } : {}) };
  });
}

export function historyOf(props: Record<string, unknown>, kind: string = 'chart'): number {
  const h = props['history'];
  const cap = kind === 'intensityChart' ? MAX_INTENSITY_HISTORY : MAX_HISTORY;
  return Math.min(cap, Math.max(1, Math.floor(finite(h) ? h : DEFAULT_HISTORY)));
}

export function updateModeOf(props: Record<string, unknown>): UpdateMode {
  const m = props['updateMode'];
  return (UPDATE_MODES as readonly unknown[]).includes(m) ? (m as UpdateMode) : 'strip';
}

export function colormapOf(props: Record<string, unknown>): ColorMapName {
  const m = props['colormap'];
  return (COLORMAPS as readonly unknown[]).includes(m) ? (m as ColorMapName) : 'viridis';
}

export function cursorsOf(props: Record<string, unknown>): CursorProps[] {
  const c = props['cursors'];
  if (!Array.isArray(c)) return [];
  const out: CursorProps[] = [];
  for (const x of c) {
    const o = obj(x);
    if (finite(o['x'])) out.push({ x: o['x'], ...(finite(o['y']) ? { y: o['y'] } : {}) });
    else if (finite(x)) out.push({ x });
  }
  return out;
}

export const legendOf = (props: Record<string, unknown>): boolean => props['legend'] !== false;

export function bitsOf(props: Record<string, unknown>): number {
  const b = props['bits'];
  return finite(b) ? Math.min(32, Math.max(1, Math.floor(b))) : 8;
}

// ---- Property node names ------------------------------------------------------------------------------------

export const CHART_PROP_NAMES = [
  'xMin', 'xMax', 'xAuto', 'xLog', 'xGrid', 'xLabel', 'xUnit',
  'yMin', 'yMax', 'yAuto', 'yLog', 'yGrid', 'yLabel', 'yUnit',
  'zMin', 'zMax', 'zAuto',
  'plotNames', 'legend', 'updateMode', 'cursors',
] as const;
export type ChartPropName = (typeof CHART_PROP_NAMES)[number];

export function isChartPropName(name: string): name is ChartPropName {
  return (CHART_PROP_NAMES as readonly string[]).includes(name);
}

/** Properties the window changes too (the user drags cursors): the engine keeps the latest from either side. */
export const UI_PROPS = ['cursors'] as const;
export const isUiProp = (name: string): boolean => (UI_PROPS as readonly string[]).includes(name);

const AXIS_FIELD: Record<string, keyof Axis> = { Min: 'min', Max: 'max', Auto: 'auto', Log: 'log', Grid: 'grid', Label: 'label', Unit: 'unit' };

/** The axis and field a property like `xMin` names, or null. */
function axisProp(name: string): { key: AxisKey; field: keyof Axis } | null {
  const m = /^([xyz])(Min|Max|Auto|Log|Grid|Label|Unit)$/.exec(name);
  return m ? { key: `${m[1]}Axis` as AxisKey, field: AXIS_FIELD[m[2]] } : null;
}

const F64: DataType = { k: 'f64' };
const BOOL: DataType = { k: 'bool' };
const STR: DataType = { k: 'string' };
export const UPDATE_MODE_TYPE: DataType = { k: 'enum', items: [...UPDATE_MODES] };
export const CURSORS_TYPE: DataType = { k: 'array', of: { k: 'record', fields: [{ name: 'x', type: F64 }, { name: 'y', type: F64 }] } };

/** The data type of a chart property's port. */
export function chartPropType(name: ChartPropName): DataType {
  if (name === 'plotNames') return { k: 'array', of: STR };
  if (name === 'legend') return BOOL;
  if (name === 'updateMode') return UPDATE_MODE_TYPE;
  if (name === 'cursors') return CURSORS_TYPE;
  const a = axisProp(name)!;
  return a.field === 'min' || a.field === 'max' ? F64 : a.field === 'label' || a.field === 'unit' ? STR : BOOL;
}

/** Why a chart property does not apply to an item kind, or null. */
export function chartPropProblem(name: ChartPropName, kind: string): string | null {
  if (!isChartKind(kind)) return 'chart properties apply to charts and graphs only';
  if (name.startsWith('z') && !isIntensityKind(kind)) return 'only intensity graphs and charts have a colour scale (z)';
  if (name === 'updateMode' && kind !== 'chart') return 'only a chart has an update mode';
  if (name === 'cursors' && isIntensityKind(kind)) return 'intensity graphs have no cursors';
  if (name === 'plotNames' && isIntensityKind(kind)) return 'intensity graphs have one colour map, not named plots';
  return null;
}

/** A chart property's value as the saved item gives it. updateMode reads as its enum index. */
export function chartPropGet(props: Record<string, unknown>, name: ChartPropName): unknown {
  const a = axisProp(name);
  if (a) return axisOf(props, a.key)[a.field];
  switch (name) {
    case 'plotNames':
      return plotsOf(props).map((p) => p.name ?? '');
    case 'legend':
      return legendOf(props);
    case 'updateMode':
      return UPDATE_MODES.indexOf(updateModeOf(props));
    case 'cursors':
      return cursorsOf(props).map((c) => ({ x: c.x, y: c.y ?? 0 }));
  }
  return undefined;
}

/** A value a program sets, checked and in its stored form. Throws with a message on a bad value. */
export function chartPropNormalise(name: ChartPropName, v: unknown, label = 'This item'): unknown {
  const a = axisProp(name);
  if (a) {
    if (a.field === 'min' || a.field === 'max') {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new Error(`${label}: ${name} needs a finite number.`);
      return n;
    }
    if (a.field === 'label' || a.field === 'unit') return String(v ?? '');
    return v === true;
  }
  switch (name) {
    case 'plotNames':
      if (!Array.isArray(v)) throw new Error(`${label}: plotNames needs a list of text.`);
      return v.map(String);
    case 'legend':
      return v === true;
    case 'updateMode': {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < UPDATE_MODES.length) return UPDATE_MODES[v];
      if (typeof v === 'string' && (UPDATE_MODES as readonly string[]).includes(v)) return v;
      throw new Error(`${label}: updateMode is one of ${UPDATE_MODES.join(', ')}. ${JSON.stringify(v)} is not.`);
    }
    case 'cursors': {
      if (!Array.isArray(v)) throw new Error(`${label}: cursors needs a list of { x, y }.`);
      return v.map((c) => {
        const o = obj(c);
        const x = Number(finite(c) ? c : o['x']);
        if (!Number.isFinite(x)) throw new Error(`${label}: each cursor needs a finite x.`);
        return { x, y: finite(o['y']) ? o['y'] : 0 };
      });
    }
  }
  return v;
}

/** The stored form as a property node returns it (updateMode as an enum index). */
export function chartPropOut(name: ChartPropName, stored: unknown): unknown {
  return name === 'updateMode' && typeof stored === 'string' ? UPDATE_MODES.indexOf(stored as UpdateMode) : stored;
}

/** Props with one property applied (stored form). Setting an axis min or max turns that axis's autoscale off. */
export function applyChartProp(props: Record<string, unknown>, name: ChartPropName, value: unknown): Record<string, unknown> {
  const a = axisProp(name);
  if (a) {
    const cur = obj(props[a.key]);
    const next: Record<string, unknown> = { ...cur, [a.field]: value };
    if (a.field === 'min' || a.field === 'max') next['auto'] = false;
    return { ...props, [a.key]: next };
  }
  switch (name) {
    case 'plotNames': {
      const names = Array.isArray(value) ? value.map(String) : [];
      const plots = plotsOf(props);
      const n = Math.max(plots.length, names.length);
      return { ...props, plots: Array.from({ length: n }, (_, i) => ({ ...plots[i], ...(i < names.length ? { name: names[i] } : {}) })) };
    }
    case 'legend':
      return { ...props, legend: value === true };
    case 'updateMode':
      return { ...props, updateMode: value };
    case 'cursors':
      return { ...props, cursors: Array.isArray(value) ? value : [] };
  }
  return props;
}

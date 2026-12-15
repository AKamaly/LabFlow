// Chart and graph settings in the Inspector: data shape, axes (autoscale, min, max, log, grid, label, unit), plots
// (names, colours, legend), history and update mode, cursors, colour map. Each change is one updatePanelItem.
import { useEffect, useState } from 'react';
import {
  COLORMAPS, UPDATE_MODES, axisOf, bitsOf, colormapOf, cursorsOf, historyOf, isAppendingChart, isIntensityKind, legendOf, plotsOf,
  updateModeOf, type AxisKey, type ChartKind, type PlotProps,
} from '../../shared/charts';
import type { PanelItem } from '../../shared/model/types';
import { defaultValue, type DataType } from '../../shared/types/datatype';
import { t } from '../i18n';
import { PALETTE_VARS } from './plots';
import './charts.css';

/** The props keys these settings own (the Inspector's generic list leaves them out). */
export const CHART_SETTING_KEYS = ['xAxis', 'yAxis', 'zAxis', 'plots', 'legend', 'history', 'updateMode', 'cursors', 'colormap', 'bits'];

const F64: DataType = { k: 'f64' };
const A = (of: DataType): DataType => ({ k: 'array', of });
const XY: DataType = { k: 'record', fields: [{ name: 'x', type: A(F64) }, { name: 'y', type: A(F64) }] };

/** The data shapes each kind takes, as an indicator type. The first is the kind's default. */
export function dataShapes(kind: ChartKind): { key: string; label: string; type: DataType }[] {
  switch (kind) {
    case 'chart':
      return [
        { key: 'one', label: t('chartSettings.shapeOnePoint'), type: F64 },
        { key: 'many', label: t('chartSettings.shapePointPerPlot'), type: A(F64) },
        { key: 'wave', label: t('chartSettings.shapeWaveform'), type: { k: 'waveform' } },
      ];
    case 'graph':
      return [
        { key: 'one', label: t('chartSettings.shapeOneArray'), type: A(F64) },
        { key: 'many', label: t('chartSettings.shape2d'), type: A(A(F64)) },
        { key: 'wave', label: t('chartSettings.shapeWaveform'), type: { k: 'waveform' } },
        { key: 'waves', label: t('chartSettings.shapeWaveforms'), type: A({ k: 'waveform' }) },
      ];
    case 'xyGraph':
      return [
        { key: 'one', label: t('chartSettings.shapeXyPair'), type: XY },
        { key: 'many', label: t('chartSettings.shapeXyPairs'), type: A(XY) },
      ];
    case 'intensityGraph':
      return [{ key: 'm', label: t('chartSettings.shape2d'), type: A(A(F64)) }];
    case 'intensityChart':
      return [
        { key: 'one', label: t('chartSettings.shapeColumn'), type: A(F64) },
        { key: 'many', label: t('chartSettings.shapeColumns'), type: A(A(F64)) },
      ];
    case 'digitalGraph':
      return [
        { key: 'lines', label: t('chartSettings.shapeLines'), type: A(A({ k: 'bool' })) },
        { key: 'words', label: t('chartSettings.shapeWords'), type: A({ k: 'u32' }) },
      ];
  }
}

function NumberInput({ value, onCommit, ariaLabel, disabled, min }: { value: number; onCommit(v: number): void; ariaLabel: string; disabled?: boolean; min?: number }): JSX.Element {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    const n = Number(v);
    if (v.trim() !== '' && Number.isFinite(n) && n !== value) onCommit(n);
    else setV(String(value));
  };
  return (
    <input type="number" aria-label={ariaLabel} value={v} disabled={disabled} min={min} onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setV(String(value));
      }} />
  );
}

function TextInput({ value, onCommit, ariaLabel }: { value: string; onCommit(v: string): void; ariaLabel: string }): JSX.Element {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => v !== value && onCommit(v);
  return (
    <input type="text" aria-label={ariaLabel} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setV(value);
      }} />
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <label className="lf-insp-row">
      <span className="lf-insp-label">{label}</span>
      <span className="lf-insp-control">{children}</span>
    </label>
  );
}

export interface ChartSettingsProps {
  item: PanelItem;
  onUpdate(patch: Partial<Omit<PanelItem, 'id'>>, label: string): void;
}

export function ChartSettings({ item, onUpdate }: ChartSettingsProps): JSX.Element {
  const kind = item.kind as ChartKind;
  const p = item.props;
  const patch = (change: Record<string, unknown>, label: string) => onUpdate({ props: { ...p, ...change } }, label);
  const intensity = isIntensityKind(kind);
  const shapes = dataShapes(kind);
  const shapeKey = shapes.find((s) => JSON.stringify(s.type) === JSON.stringify(item.type))?.key ?? '';
  const plots = plotsOf(p);
  const rows = Math.max(plots.length, kind === 'digitalGraph' || intensity ? 0 : 1);
  const modeLabel: Record<string, string> = { strip: t('chartSettings.modeStrip'), scope: t('chartSettings.modeScope'), sweep: t('chartSettings.modeSweep') };
  const mapLabel: Record<string, string> = { viridis: t('chartSettings.mapViridis'), gray: t('chartSettings.mapGray'), heat: t('chartSettings.mapHeat') };

  const axisRows = (key: AxisKey, title: string) => {
    const a = axisOf(p, key);
    const set = (change: Record<string, unknown>, label: string) => patch({ [key]: { ...(p[key] as object | undefined), ...change } }, label);
    const linesKind = !intensity && kind !== 'digitalGraph';
    return (
      <>
        <div className="lf-insp-section">{title}</div>
        <Row label={t('chartSettings.autoscale')}>
          <input type="checkbox" aria-label={`${title} ${t('chartSettings.autoscale')}`} checked={a.auto} onChange={(e) => set({ auto: e.target.checked }, 'Autoscale')} />
        </Row>
        <Row label={t('chartSettings.minimum')}>
          <NumberInput ariaLabel={`${title} ${t('chartSettings.minimum')}`} value={a.min} disabled={a.auto} onCommit={(v) => set({ min: v }, 'Axis minimum')} />
        </Row>
        <Row label={t('chartSettings.maximum')}>
          <NumberInput ariaLabel={`${title} ${t('chartSettings.maximum')}`} value={a.max} disabled={a.auto} onCommit={(v) => set({ max: v }, 'Axis maximum')} />
        </Row>
        {linesKind || key === 'zAxis' ? (
          <Row label={t('chartSettings.logScale')}>
            <input type="checkbox" aria-label={`${title} ${t('chartSettings.logScale')}`} checked={a.log} onChange={(e) => set({ log: e.target.checked }, 'Axis scale')} />
          </Row>
        ) : null}
        {key !== 'zAxis' ? (
          <Row label={t('chartSettings.grid')}>
            <input type="checkbox" aria-label={`${title} ${t('chartSettings.grid')}`} checked={a.grid} onChange={(e) => set({ grid: e.target.checked }, 'Axis grid')} />
          </Row>
        ) : null}
        <Row label={t('chartSettings.axisLabel')}>
          <TextInput ariaLabel={`${title} ${t('chartSettings.axisLabel')}`} value={a.label} onCommit={(v) => set({ label: v }, 'Axis label')} />
        </Row>
        <Row label={t('chartSettings.unit')}>
          <TextInput ariaLabel={`${title} ${t('chartSettings.unit')}`} value={a.unit} onCommit={(v) => set({ unit: v }, 'Axis unit')} />
        </Row>
      </>
    );
  };

  const setPlot = (i: number, change: PlotProps) => {
    const next = Array.from({ length: Math.max(plots.length, i + 1) }, (_, k) => ({ ...plots[k] }));
    next[i] = { ...next[i], ...change };
    for (const k of Object.keys(next[i]) as (keyof PlotProps)[]) if (!next[i][k]) delete next[i][k];
    patch({ plots: next }, 'Plot settings');
  };

  return (
    <div data-testid="chart-settings">
      <div className="lf-insp-section">{t('chartSettings.data')}</div>
      {shapes.length > 1 ? (
        <Row label={t('chartSettings.dataShape')}>
          <select aria-label={t('chartSettings.dataShape')} value={shapeKey}
            onChange={(e) => {
              const s = shapes.find((x) => x.key === e.target.value);
              const apply = onUpdate;
              if (s) apply({ type: s.type, value: defaultValue(s.type) }, 'Change data shape');
            }}>
            {!shapeKey ? <option value="">{t('chartSettings.shapeOther')}</option> : null}
            {shapes.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Row>
      ) : null}
      {isAppendingChart(kind) ? (
        <Row label={t('chartSettings.history')}>
          <NumberInput ariaLabel={t('chartSettings.history')} min={1} value={historyOf(p, kind)} onCommit={(v) => patch({ history: Math.max(1, Math.floor(v)) }, 'Chart history')} />
        </Row>
      ) : null}
      {kind === 'chart' ? (
        <Row label={t('chartSettings.updateMode')}>
          <select aria-label={t('chartSettings.updateMode')} value={updateModeOf(p)} onChange={(e) => patch({ updateMode: e.target.value }, 'Update mode')}>
            {UPDATE_MODES.map((m) => <option key={m} value={m}>{modeLabel[m]}</option>)}
          </select>
        </Row>
      ) : null}
      {kind === 'digitalGraph' ? (
        <Row label={t('chartSettings.bits')}>
          <NumberInput ariaLabel={t('chartSettings.bits')} min={1} value={bitsOf(p)} onCommit={(v) => patch({ bits: Math.min(32, Math.max(1, Math.floor(v))) }, 'Digital lines')} />
        </Row>
      ) : null}
      {intensity ? (
        <Row label={t('chartSettings.colormap')}>
          <select aria-label={t('chartSettings.colormap')} value={colormapOf(p)} onChange={(e) => patch({ colormap: e.target.value }, 'Colour map')}>
            {COLORMAPS.map((m) => <option key={m} value={m}>{mapLabel[m]}</option>)}
          </select>
        </Row>
      ) : null}
      <Row label={intensity ? t('chartSettings.showColorScale') : t('chartSettings.showLegend')}>
        <input type="checkbox" aria-label={intensity ? t('chartSettings.showColorScale') : t('chartSettings.showLegend')} checked={legendOf(p)}
          onChange={(e) => patch({ legend: e.target.checked }, 'Legend')} />
      </Row>
      {!intensity ? (
        <Row label={t('chartSettings.cursors')}>
          <input type="checkbox" aria-label={t('chartSettings.cursors')} checked={cursorsOf(p).length > 0}
            onChange={(e) => {
              const x = axisOf(p, 'xAxis');
              const span = x.max - x.min;
              patch({ cursors: e.target.checked ? [{ x: x.min + span / 3 }, { x: x.min + (2 * span) / 3 }] : [] }, 'Cursors');
            }} />
        </Row>
      ) : null}

      {!intensity ? (
        <>
          <div className="lf-insp-section">{kind === 'digitalGraph' ? t('chartSettings.lines') : t('chartSettings.plots')}</div>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="lf-insp-row">
              <span className="lf-insp-label">{kind === 'digitalGraph' ? t('chartView.line', { i }) : t('chartView.plot2', { i })}</span>
              <span className="lf-insp-control lf-chart-settings-plot">
                <TextInput ariaLabel={t('chartSettings.plotName', { i })} value={plots[i]?.name ?? ''} onCommit={(v) => setPlot(i, { name: v })} />
                <select aria-label={t('chartSettings.plotColor', { i })} value={plots[i]?.color ?? ''} onChange={(e) => setPlot(i, { color: e.target.value })}>
                  <option value="">{t('chartSettings.colorAuto')}</option>
                  {PALETTE_VARS.map((v, k) => <option key={v} value={`var(${v})`}>{t('chartSettings.colorTheme', { n: k + 1 })}</option>)}
                  {plots[i]?.color && !plots[i]!.color!.startsWith('var(') ? <option value={plots[i]!.color}>{plots[i]!.color}</option> : null}
                </select>
              </span>
            </div>
          ))}
          <button type="button" onClick={() => patch({ plots: Array.from({ length: rows + 1 }, (_, k) => ({ ...plots[k] })) }, 'Add plot')}>
            {t('chartSettings.addPlot')}
          </button>
        </>
      ) : null}

      {axisRows('xAxis', t('chartSettings.xAxis'))}
      {kind !== 'digitalGraph' ? axisRows('yAxis', t('chartSettings.yAxis')) : null}
      {intensity ? axisRows('zAxis', t('chartSettings.zAxis')) : null}
    </div>
  );
}

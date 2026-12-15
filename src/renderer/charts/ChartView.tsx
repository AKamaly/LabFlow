// Charts and graphs on the panel: chart (history), graph, XY graph, intensity graph and chart, digital waveform graph.
// Drawn on one canvas, at most once per animation frame: engine writes only update buffers and ask for a frame, so
// a 1 kHz point stream (batched by the engine every 16 ms) never blocks the UI. Settings come from the item's props
// (src/shared/charts.ts). Right-click for Export Data to CSV, Copy Image, Export Image and cursors.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './charts.css';
import {
  axisOf, bitsOf, colormapOf, cursorsOf, historyOf, isAppendingChart, isIntensityKind, legendOf, plotsOf, updateModeOf,
  type Axis, type ChartKind,
} from '../../shared/charts';
import { ContextMenu, type MenuState } from '../diagram/ContextMenu';
import type { MenuItem } from '../diagram/context';
import { t } from '../i18n';
import { useMirror } from '../store/mirror';
import { ChartBuffer, ColumnBuffer, chartFrame, chartPoints } from './buffer';
import { gradientCss, intensityPixels, matrixHeight, toMatrix } from './colormap';
import { clampToRange, cursorDelta, defaultCursors, readCursor, type CursorReading } from './cursor';
import { matrixCsv, seriesCsv } from './csv';
import { digitalLength, digitalLines, digitalWordAt } from './digital';
import { drawScene, type Body, type Colors, type Drawn, type Scene } from './draw';
import { chartStep, type ChartSeen } from './history';
import { PALETTE_VARS, graphSeries, plotStyle, seriesXRange, visibleYRange, type Series } from './plots';
import { dataRange, formatValue, resolveRange, type Range } from './scale';

export interface ChartViewProps {
  kind: ChartKind;
  /** The latest value written to the indicator. */
  value: unknown;
  /** Bump this on every write so repeated equal numbers still append to a chart. */
  tick?: number;
  /** The item's props: axes, plots, legend, history, update mode, cursors, colour map (src/shared/charts.ts). */
  props?: Record<string, unknown>;
  /** Overrides props.history. */
  history?: number;
  /** Charts: ms since epoch when the run started, so waveform times read from 0. */
  runStartMs?: number;
  /** Changes when a new run starts: a chart clears its history. */
  runId?: string | number;
  width: number;
  height: number;
  /** The item's label, for export file names. */
  name?: string;
  /** Cursor readings changed (the user dragged one, or the data under it changed); the shell tells a running program. */
  onProp?(name: 'cursors', value: CursorReading[]): void;
}

const LEGEND_PX = 18;
const READOUT_PX = 16;
const COLORBAR_PX = 64;
/** At most this often, cursor readings go to the running program. */
const CURSOR_SEND_MS = 100;

function readColors(el: HTMLElement): { colors: Colors; palette: string[] } {
  const cs = getComputedStyle(el);
  const v = (name: string) => cs.getPropertyValue(name).trim() || 'currentColor';
  return {
    colors: { fg: v('--fg'), muted: v('--muted'), grid: v('--grid'), border: v('--border'), panel: v('--panel'), subtle: v('--subtle'),
      font: cs.fontFamily || 'sans-serif' },
    palette: PALETTE_VARS.map(v),
  };
}

/** A colour the canvas can use: `var(--x)` (a theme colour picked in the Inspector) becomes its current value. */
function resolveColor(el: HTMLElement, c: string): string {
  const m = /^var\((--[\w-]+)\)$/.exec(c.trim());
  return m ? getComputedStyle(el).getPropertyValue(m[1]).trim() || 'currentColor' : c;
}

const axisTitle = (a: Axis): string => (a.label && a.unit ? `${a.label} (${a.unit})` : a.label || a.unit);
const defaultPlotName = (i: number) => t('chartView.plot2', { i });
/** A lone plot is just "Plot"; several are numbered from 0. */
const plotNamer = (count: number) => (count === 1 ? () => t('chartView.plot') : defaultPlotName);
const lineName = (i: number) => t('chartView.line', { i });

/** Data a non-appending kind derives from its value (recomputed only when the value changes). */
interface Derived { series: Series[]; matrix: number[][]; lines: number[][] }

export function ChartView(props: ChartViewProps): JSX.Element {
  const { kind, value, tick, runStartMs, runId, width, height, onProp } = props;
  // A run's property overrides rebuild the props object on every render; key it by content so nothing redraws for that.
  const propsKey = JSON.stringify(props.props ?? {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const itemProps = useMemo<Record<string, unknown>>(() => props.props ?? {}, [propsKey]);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const handles = useRef<(HTMLDivElement | null)[]>([]);
  const [scheme, setScheme] = useState(0);
  const [plotCount, setPlotCount] = useState(0);
  const [readout, setReadout] = useState<{ c: CursorReading[]; d: { dx: number; dy: number } | null } | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [palette, setPalette] = useState<string[]>([]);
  const [zShown, setZShown] = useState<Range | null>(null);
  const plotCountRef = useRef(0);
  const readoutJson = useRef('null');
  const zJson = useRef('null');

  const appending = isAppendingChart(kind);
  const history = props.history ?? historyOf(itemProps, kind);
  const mode = updateModeOf(itemProps);
  const showLegend = legendOf(itemProps);
  const plots = useMemo(() => plotsOf(itemProps), [itemProps]);
  const intensity = isIntensityKind(kind);
  const savedCursors = useMemo(() => cursorsOf(itemProps).map((c) => c.x), [itemProps]);

  // Cursors: x positions in data units. Saved ones show from the start; the menu shows two more for this view.
  const [cursors, setCursors] = useState<number[] | null>(savedCursors.length ? savedCursors : null);
  const savedKey = JSON.stringify(savedCursors);
  useEffect(() => {
    setCursors(savedCursors.length ? savedCursors : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const buf = useRef<ChartBuffer>(new ChartBuffer(history));
  const cols = useRef<ColumnBuffer>(new ColumnBuffer(history));
  const seen = useRef<ChartSeen | null>(null);
  const startedAt = useRef(Date.now());
  const prevSec = useRef<number | undefined>(undefined);
  const drawn = useRef<Drawn | null>(null);
  const lastScene = useRef<{ series: Series[]; matrix: number[][]; lines: number[][]; names: string[] } | null>(null);
  const colors = useRef<{ colors: Colors; palette: string[] } | null>(null);
  const sent = useRef<{ json: string; at: number; timer: ReturnType<typeof setTimeout> | null }>({ json: '', at: 0, timer: null });

  // Recolour when macOS flips between light and dark.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setScheme((n) => n + 1);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const derived = useMemo<Derived>(() => {
    if (kind === 'graph' || kind === 'xyGraph') return { series: graphSeries(kind, value), matrix: [], lines: [] };
    if (kind === 'intensityGraph') return { series: [], matrix: toMatrix(value), lines: [] };
    if (kind === 'digitalGraph') return { series: [], matrix: [], lines: digitalLines(value, bitsOf(itemProps)) };
    return { series: [], matrix: [], lines: [] };
  }, [kind, value, itemProps]);

  // Everything paint() reads, current as of the last render.
  const live = useRef({ kind, itemProps, derived, mode, plots, cursors, onProp, width, height, showLegend });
  live.current = { kind, itemProps, derived, mode, plots, cursors, onProp, width, height, showLegend };

  const canvasW = Math.max(40, width - (intensity && showLegend ? COLORBAR_PX : 0));
  const canvasH = Math.max(30, height - (showLegend && !intensity ? LEGEND_PX : 0) - (cursors && !intensity ? READOUT_PX : 0));

  const paint = useCallback(() => {
    const el = canvas.current;
    const hostEl = host.current;
    if (!el || !hostEl) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    colors.current ??= readColors(hostEl);
    const { colors: c, palette } = colors.current;
    const L = live.current;
    const p = L.itemProps;
    const xAxis = axisOf(p, 'xAxis');
    const yAxis = axisOf(p, 'yAxis');
    const w = el.width / (window.devicePixelRatio || 1);
    const h = el.height / (window.devicePixelRatio || 1);
    let body: Body;
    let xr: Range;
    let yr: Range;
    let series: Series[] = [];
    let matrix: number[][] = [];
    let lines: number[][] = [];
    const names: string[] = [];
    if (L.kind === 'chart' || L.kind === 'graph' || L.kind === 'xyGraph') {
      let fixedX: Range | null = null;
      let sweepAt: number | null = null;
      if (L.kind === 'chart') {
        const f = chartFrame(buf.current, L.mode);
        series = f.series;
        fixedX = f.xRange;
        sweepAt = f.sweepAt;
      } else series = L.derived.series;
      const xData = fixedX ?? (xAxis.log ? dataRange(series.map((s) => s.x), true) : seriesXRange(series));
      xr = resolveRange(xAxis, xData, 0);
      yr = resolveRange(yAxis, visibleYRange(series, xr, yAxis.log), 0.05);
      // data-points: how many samples the first plot holds, so tests can see a chart fill during a run.
      hostEl?.setAttribute('data-points', String(series[0]?.x.length ?? 0));
      const styles = series.map((_, i) => plotStyle(i, L.plots, palette, plotNamer(series.length)));
      styles.forEach((s) => names.push(s.name));
      body = { t: 'lines', series, colors: styles.map((s) => resolveColor(hostEl, s.color)), sweepAt };
    } else if (isIntensityKind(L.kind)) {
      matrix = L.kind === 'intensityGraph' ? L.derived.matrix : cols.current.matrix();
      const mw = matrix.length;
      const mh = matrixHeight(matrix);
      xr = resolveRange({ ...xAxis, log: false }, mw ? { min: 0, max: mw } : null, 0);
      yr = resolveRange({ ...yAxis, log: false }, mh ? { min: 0, max: mh } : null, 0);
      const zAxis = axisOf(p, 'zAxis');
      const z = resolveRange(zAxis, dataRange(matrix, zAxis.log), 0);
      body = { t: 'intensity', image: mw && mh ? intensityPixels(matrix, z, zAxis.log, colormapOf(p)) : null };
      const zj = mw && mh ? JSON.stringify(z) : 'null';
      if (zj !== zJson.current) {
        zJson.current = zj;
        setZShown(mw && mh ? z : null);
      }
    } else {
      lines = L.derived.lines;
      const n = digitalLength(lines);
      xr = resolveRange({ ...xAxis, log: false }, n ? { min: 0, max: n } : null, 0);
      yr = { min: 0, max: 1 };
      const styles = lines.map((_, i) => plotStyle(i, L.plots, palette, lineName));
      styles.forEach((s) => names.push(s.name));
      body = { t: 'digital', lines, names, colors: styles.map((s) => resolveColor(hostEl, s.color)) };
    }

    // Cursor readings (on plot 1; a digital cursor reads the word of all lines at its sample).
    const readings: CursorReading[] = [];
    if (L.cursors && body.t !== 'intensity') {
      for (const x of L.cursors) {
        if (body.t === 'digital') {
          const i = Math.max(0, Math.min(digitalLength(lines) - 1, Math.floor(x)));
          readings.push({ x: i, y: lines.length ? digitalWordAt(lines, i) : NaN });
        } else readings.push(readCursor(series, 0, x));
      }
    }
    const scene: Scene = {
      width: w, height: h, colors: c, body,
      x: { range: xr, axis: xAxis, title: axisTitle(xAxis) },
      y: { range: yr, axis: yAxis, title: body.t === 'digital' ? '' : axisTitle(yAxis) },
      cursors: (L.cursors ?? []).map((x, i) => ({ x: body.t === 'digital' ? Math.floor(x) + 0.5 : x, y: readings[i]?.y ?? NaN, color: i === 0 ? c.fg : c.muted })),
    };
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawn.current = drawScene(ctx, scene);
    lastScene.current = { series, matrix, lines, names };
    el.dataset['painted'] = String(Number(el.dataset['painted'] ?? 0) + 1);

    // Cursor handles sit over the canvas so they can be dragged even while the panel is being edited.
    const d = drawn.current;
    handles.current.forEach((hd, i) => {
      if (!hd) return;
      const x = L.cursors?.[i];
      const px = x === undefined ? NaN : d.xt.toPx(body.t === 'digital' ? Math.floor(x) + 0.5 : x);
      if (!Number.isFinite(px) || px < d.area.left - 1 || px > d.area.right + 1) {
        hd.style.display = 'none';
        return;
      }
      hd.style.display = 'block';
      hd.style.left = `${px - 4}px`;
      hd.style.top = `${d.area.top}px`;
      hd.style.height = `${d.area.bottom - d.area.top}px`;
    });

    if (L.kind === 'chart' && buf.current.plots !== plotCountRef.current) {
      plotCountRef.current = buf.current.plots;
      setPlotCount(buf.current.plots);
    } else if (L.kind !== 'chart' && names.length !== plotCountRef.current) {
      plotCountRef.current = names.length;
      setPlotCount(names.length);
    }
    const next = L.cursors && body.t !== 'intensity'
      ? { c: readings, d: readings.length >= 2 ? cursorDelta(readings[0], readings[1]) : null } : null;
    const nextJson = JSON.stringify(next);
    if (nextJson !== readoutJson.current) {
      readoutJson.current = nextJson;
      setReadout(next);
    }
    if (L.onProp && next) sendCursors(next.c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendCursors = (c: CursorReading[]) => {
    const json = JSON.stringify(c);
    const s = sent.current;
    if (json === s.json) return;
    const go = () => {
      s.timer = null;
      s.at = Date.now();
      const cur = JSON.stringify(c);
      s.json = cur;
      live.current.onProp?.('cursors', c.map((r) => ({ x: r.x, y: Number.isFinite(r.y) ? r.y : 0 })));
    };
    if (s.timer) clearTimeout(s.timer);
    const wait = CURSOR_SEND_MS - (Date.now() - s.at);
    if (wait <= 0) go();
    else s.timer = setTimeout(go, wait);
  };
  useEffect(() => () => {
    if (sent.current.timer) clearTimeout(sent.current.timer);
  }, []);

  // One frame at a time: any number of writes between frames cost one paint.
  const raf = useRef(0);
  const schedule = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      paint();
    });
  }, [paint]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // Appending kinds keep a history; a new run clears it.
  useEffect(() => {
    if (!appending) return;
    const step = chartStep(seen.current, { value, tick, runId });
    if (step === 'skip') return;   // also the StrictMode replay
    if (step === 'reset') {
      buf.current.clear();
      cols.current.clear();
      startedAt.current = Date.now();
      prevSec.current = undefined;
    }
    seen.current = { value, tick, runId };
    if (kind === 'chart') {
      const start = runStartMs ?? startedAt.current;
      const now = (Date.now() - start) / 1000;
      for (const pt of chartPoints(value, { nowSec: now, prevSec: prevSec.current, runStartMs: start, lastX: buf.current.lastX() })) buf.current.push(pt);
      prevSec.current = now;
    } else {
      cols.current.push(value);
    }
    schedule();
  }, [appending, kind, value, tick, runId, runStartMs, schedule]);

  useEffect(() => {
    buf.current.resize(history);
    cols.current.resize(history);
    schedule();
  }, [history, schedule]);

  // Graph data, settings and cursors repaint on the next frame.
  useEffect(() => {
    schedule();
  }, [derived, itemProps, cursors, mode, schedule]);

  // Size and theme: resize the backing store now, then repaint.
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(canvasW * dpr);
    el.height = Math.round(canvasH * dpr);
    el.style.width = `${canvasW}px`;
    el.style.height = `${canvasH}px`;
    colors.current = host.current ? readColors(host.current) : null;
    const pal = colors.current?.palette ?? [];
    setPalette((cur) => (cur.join() === pal.join() ? cur : pal));
    paint();
  }, [canvasW, canvasH, scheme, paint]);

  // ---- Cursor dragging --------------------------------------------------------------------------------------
  const drag = useRef<number | null>(null);
  const onHandleDown = (i: number) => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = i;
  };
  const onHandleMove = (e: React.PointerEvent) => {
    const i = drag.current;
    const d = drawn.current;
    const el = canvas.current;
    if (i === null || !d || !el || !cursors) return;
    e.stopPropagation();
    const px = e.clientX - el.getBoundingClientRect().left;
    const x = clampToRange(d.xt.fromPx(px), { min: d.xt.fromPx(d.area.left), max: d.xt.fromPx(d.area.right) });
    const next = cursors.slice();
    next[i] = x;
    setCursors(next);
  };
  const onHandleUp = (e: React.PointerEvent) => {
    if (drag.current === null) return;
    e.stopPropagation();
    drag.current = null;
  };

  const showCursors = () => {
    const d = drawn.current;
    if (!d) return;
    const xr = { min: d.xt.fromPx(d.area.left), max: d.xt.fromPx(d.area.right) };
    setCursors(defaultCursors(xr, axisOf(itemProps, 'xAxis').log && !isIntensityKind(kind) && kind !== 'digitalGraph').map((c) => c.x));
  };

  // ---- Export ----------------------------------------------------------------------------------------------
  const fileBase = (props.name || t(`ops.${kind}` as 'ops.chart')).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'chart';
  const notify = (text: string, tone: 'info' | 'bad' = 'info') => useMirror.getState().toast(text, tone);

  const csvText = (): string => {
    const s = lastScene.current;
    if (!s) return '';
    if (isIntensityKind(kind)) return matrixCsv(s.matrix);
    if (kind === 'digitalGraph') return matrixCsv(s.lines);
    return seriesCsv(s.series, s.names, axisTitle(axisOf(itemProps, 'xAxis')) || 'x');
  };

  const pngBytes = async (): Promise<Uint8Array | null> => {
    const el = canvas.current;
    const hostEl = host.current;
    if (!el || !hostEl) return null;
    paint();
    const dpr = window.devicePixelRatio || 1;
    const out = document.createElement('canvas');
    out.width = Math.round(width * dpr);
    out.height = Math.round(height * dpr);
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    const c = (colors.current ?? readColors(hostEl)).colors;
    ctx.fillStyle = c.panel;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(el, 0, 0);
    ctx.scale(dpr, dpr);
    ctx.font = `11px ${c.font}`;
    ctx.textBaseline = 'middle';
    // The legend, readout and colour scale are HTML; draw what they show.
    for (const node of hostEl.querySelectorAll<HTMLElement>('[data-export-text]')) {
      const r = node.getBoundingClientRect();
      const h0 = hostEl.getBoundingClientRect();
      const swatch = node.dataset['swatch'];
      let x = r.left - h0.left;
      const y = r.top - h0.top + r.height / 2;
      if (swatch) {
        ctx.fillStyle = resolveColor(hostEl, swatch);
        ctx.fillRect(x, y - 4, 10, 8);
        x += 14;
      }
      ctx.fillStyle = c.muted;
      ctx.fillText(node.dataset['exportText'] ?? '', x, y);
    }
    const bar = hostEl.querySelector<HTMLElement>('[data-testid="chart-colorbar-scale"]');
    if (bar) {
      const r = bar.getBoundingClientRect();
      const h0 = hostEl.getBoundingClientRect();
      const g = ctx.createLinearGradient(0, r.bottom - h0.top, 0, r.top - h0.top);
      const stops = getComputedStyle(bar).backgroundImage.match(/rgb\([^)]*\)/g) ?? [];
      stops.forEach((s, i) => g.addColorStop(stops.length > 1 ? i / (stops.length - 1) : 0, s));
      ctx.fillStyle = g;
      ctx.fillRect(r.left - h0.left, r.top - h0.top, r.width, r.height);
    }
    const blob = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  };

  const exportCsv = async () => {
    const r = await window.lf.dialog.saveBytes(`${fileBase}.csv`, new TextEncoder().encode(csvText()));
    if (!r.ok) notify(r.error, 'bad');
    else if (r.value) notify(t('chartView.savedTo', { path: r.value }));
  };
  const exportImage = async () => {
    const png = await pngBytes();
    if (!png) return notify(t('chartView.imageFailed'), 'bad');
    const r = await window.lf.dialog.saveBytes(`${fileBase}.png`, png);
    if (!r.ok) notify(r.error, 'bad');
    else if (r.value) notify(t('chartView.savedTo', { path: r.value }));
  };
  const copyImage = async () => {
    const png = await pngBytes();
    if (!png) return notify(t('chartView.imageFailed'), 'bad');
    const r = await window.lf.capture.copyImage(png);
    notify(r.ok ? t('chartView.imageCopied') : r.error, r.ok ? 'info' : 'bad');
  };

  // Right-click anywhere on the item (its body ignores the pointer while the panel is being edited).
  useEffect(() => {
    const target = host.current?.closest<HTMLElement>('.lf-item') ?? host.current;
    if (!target) return;
    const on = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setMenu({ x: e.clientX, y: e.clientY, items: [] });
    };
    target.addEventListener('contextmenu', on);
    return () => target.removeEventListener('contextmenu', on);
  }, []);

  const menuItems: MenuItem[] = [
    { label: t('chartView.exportCsv'), onClick: () => void exportCsv() },
    { label: t('chartView.copyImage'), onClick: () => void copyImage() },
    { label: t('chartView.exportImage'), onClick: () => void exportImage() },
    ...(!intensity ? [{ label: '', separator: true },
      { label: cursors ? t('chartView.hideCursors') : t('chartView.showCursors'), onClick: () => (cursors ? setCursors(null) : showCursors()) }] : []),
    ...(appending ? [{ label: t('chartView.clearChart'), onClick: () => {
      buf.current.clear();
      cols.current.clear();
      schedule();
    } }] : []),
  ];

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  // ---- Legend, readout, colour scale --------------------------------------------------------------------------
  const legendNames = Array.from({ length: plotCount }, (_, i) =>
    plotStyle(i, plots, palette, kind === 'digitalGraph' ? lineName : plotNamer(plotCount)));
  const z = zShown;
  const zAxis = axisOf(itemProps, 'zAxis');

  return (
    <div ref={host} className="lf-chart" style={{ width, height }} data-testid={`chart-${kind}`} data-kind={kind}>
      <div className="lf-chart-row" style={{ height: canvasH }}>
        <div className="lf-chart-plot" style={{ width: canvasW, height: canvasH }}>
          <canvas ref={canvas} data-testid="chart-canvas" />
          {(cursors ?? []).map((_, i) => (
            <div
              key={i} ref={(el) => { handles.current[i] = el; }} className="lf-chart-cursor" data-testid={`chart-cursor-${i + 1}`}
              title={t('chartView.dragCursor', { n: i + 1 })}
              onPointerDown={onHandleDown(i)} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}
            />
          ))}
        </div>
        {intensity && showLegend ? (
          <div className="lf-chart-colorbar" data-testid="chart-colorbar" style={{ width: COLORBAR_PX, height: canvasH }}>
            <span className="lf-chart-colorbar-label" data-export-text={z ? formatValue(z.max) : ''}>{z ? formatValue(z.max) : ''}</span>
            <div className="lf-chart-colorbar-scale" data-testid="chart-colorbar-scale" style={{ background: gradientCss(colormapOf(itemProps)) }} />
            <span className="lf-chart-colorbar-label" data-export-text={z ? formatValue(z.min) : ''}>{z ? formatValue(z.min) : ''}</span>
            {axisTitle(zAxis) ? <span className="lf-chart-colorbar-title" title={axisTitle(zAxis)} data-export-text={axisTitle(zAxis)}>{axisTitle(zAxis)}</span> : null}
          </div>
        ) : null}
      </div>
      {showLegend && !intensity ? (
        <div className="lf-chart-legend" data-testid="chart-legend">
          {legendNames.map((s, i) => (
            <span key={i} className="lf-chart-legend-entry" data-testid="chart-legend-entry" data-export-text={s.name} data-swatch={s.color}>
              <span className="lf-chart-swatch" style={{ background: s.color }} />{s.name}
            </span>
          ))}
        </div>
      ) : null}
      {cursors && !intensity ? (
        <div className="lf-chart-readout" data-testid="chart-readout">
          {(readout?.c ?? []).map((r, i) => {
            const text = t('chartView.cursorReading', { n: i + 1, x: formatValue(r.x), y: formatValue(r.y) });
            return <span key={i} data-export-text={text}>{text}</span>;
          })}
          {readout?.d ? (() => {
            const text = t('chartView.cursorDelta', { dx: formatValue(readout.d.dx), dy: formatValue(readout.d.dy) });
            return <span data-export-text={text}>{text}</span>;
          })() : null}
        </div>
      ) : null}
      {/* Portal events still bubble through React to the panel item; keep them in the menu. */}
      {menu ? createPortal(
        <div onPointerDown={stop} onPointerUp={stop} onMouseDown={stop} onClick={stop} onDoubleClick={stop} onContextMenu={stop}>
          <ContextMenu menu={{ ...menu, items: menuItems }} onClose={() => setMenu(null)} />
        </div>, document.body) : null}
    </div>
  );
}

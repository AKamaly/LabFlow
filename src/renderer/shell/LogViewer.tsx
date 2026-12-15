// Data log viewer: a channel tree on the left, a zoomable plot on the right, and CSV export for the selected channel.
// Self-contained: it takes an opened LogFile (the reader API) and draws it. The shell mounts it for a .lflog.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { channelToCsv, csvFileName } from '../../shared/datalog/csv';
import type { ChannelInfo, LogFile } from '../../shared/datalog/format';
import { t as tr } from '../i18n';

export interface LogViewerProps {
  file: LogFile;
  /** Shown in the header, usually the file name. */
  title?: string;
  /** Called with a suggested file name and the CSV text. Without it the viewer downloads the file itself. */
  onExportCsv?: (suggestedName: string, csv: string) => void;
}

interface Selection { group: string; channel: ChannelInfo }

const box: CSSProperties = { display: 'flex', flexDirection: 'column', minHeight: 0 };
const muted: CSSProperties = { color: 'var(--muted, GrayText)' };
const btn: CSSProperties = {
  font: 'inherit', fontSize: 12, padding: '4px 10px', borderRadius: 6, cursor: 'pointer',
  border: '1px solid var(--border, ButtonBorder)', background: 'var(--card, ButtonFace)', color: 'var(--fg, ButtonText)',
};

function cssVar(el: Element, name: string, fallback: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

export function LogViewer({ file, title, onExportCsv }: LogViewerProps) {
  const groups = file.header.groups;
  const firstNumeric = useMemo<Selection | null>(() => {
    for (const g of groups) for (const c of g.channels) if (c.type !== 'text') return { group: g.name, channel: c };
    const g = groups.find((x) => x.channels.length);
    return g ? { group: g.name, channel: g.channels[0] } : null;
  }, [groups]);
  const [sel, setSel] = useState<Selection | null>(firstNumeric);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const plotRef = useRef<HTMLDivElement>(null);
  const chart = useRef<uPlot | null>(null);
  const full = useRef<{ min: number; max: number } | null>(null);

  const numeric = sel && sel.channel.type !== 'text';
  const count = sel ? file.length(sel.group, sel.channel.name) : 0;

  useEffect(() => {
    const host = plotRef.current;
    chart.current?.destroy();
    chart.current = null;
    full.current = null;
    if (!host || !sel || !numeric) return;
    let data: Float64Array;
    try {
      data = file.channel(sel.group, sel.channel.name) as Float64Array;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    setError(null);
    const dt = sel.channel.dt;
    const x = new Float64Array(data.length);
    for (let i = 0; i < x.length; i++) x[i] = dt ? i * dt : i;
    const fg = cssVar(host, '--muted', 'GrayText');
    const grid = cssVar(host, '--grid', 'GrayText');
    const line = cssVar(host, '--accent', 'Highlight');
    const axis = { stroke: fg, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid, width: 1 } };
    const unit = sel.channel.unit;
    const w = Math.max(240, host.clientWidth);
    const h = Math.max(160, host.clientHeight);
    full.current = x.length ? { min: x[0], max: x[x.length - 1] } : null;
    chart.current = new uPlot({
      width: w, height: h,
      scales: { x: { time: false } },
      legend: { show: false },
      cursor: { drag: { x: true, y: false, setScale: true } },
      axes: [
        { ...axis, label: dt ? tr('logViewer.timeS') : tr('logViewer.sample') },
        { ...axis, label: unit ? `${sel.channel.name} (${unit})` : sel.channel.name },
      ],
      series: [{ label: dt ? tr('logViewer.timeS') : tr('logViewer.sample') }, { label: sel.channel.name, stroke: line, width: 1.5, points: { show: x.length < 200 } }],
    }, [x, data], host);
    const ro = new ResizeObserver(() => chart.current?.setSize({ width: Math.max(240, host.clientWidth), height: Math.max(160, host.clientHeight) }));
    ro.observe(host);
    return () => {
      ro.disconnect();
      chart.current?.destroy();
      chart.current = null;
    };
  }, [file, sel, numeric]);

  const zoom = (factor: number) => {
    const c = chart.current;
    if (!c) return;
    const { min, max } = c.scales.x;
    if (min == null || max == null) return;
    const mid = (min + max) / 2;
    const half = ((max - min) / 2) * factor;
    c.setScale('x', { min: mid - half, max: mid + half });
  };
  const reset = () => {
    const f = full.current;
    if (f) chart.current?.setScale('x', f);
  };

  const exportCsv = () => {
    if (!sel) return;
    try {
      const csv = channelToCsv(file, sel.group, sel.channel.name);
      const name = csvFileName(sel.group, sel.channel.name);
      if (onExportCsv) onExportCsv(name, csv);
      else {
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const propEntries = Object.entries(file.props);
  const textRows = sel && !numeric ? (file.channel(sel.group, sel.channel.name, 0, 500) as string[]) : [];

  return (
    <div role="region" aria-label={tr('logViewer.dataLogViewer')} style={{ ...box, height: '100%', background: 'var(--bg, Canvas)', color: 'var(--fg, CanvasText)', fontSize: 13 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, padding: '10px 14px', borderBottom: '1px solid var(--border, ButtonBorder)' }}>
        <strong>{title ?? tr('common.dataLog')}</strong>
        <span style={muted}>{file.header.program ? tr('logViewer.createdFrom', { program: file.header.program, created: file.header.created }) : tr('logViewer.created', { created: file.header.created })}</span>
        {file.truncated && (
          <span role="status" style={{ color: 'var(--warn, CanvasText)', fontWeight: 600 }}>
            {tr('logViewer.thisLogWasCutOff')}
          </span>
        )}
      </div>
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <nav aria-label={tr('logViewer.channels')} style={{ ...box, width: 240, flexShrink: 0, overflow: 'auto', borderRight: '1px solid var(--border, ButtonBorder)', background: 'var(--panel, Canvas)', padding: '8px 0' }}>
          {groups.length === 0 && <div style={{ padding: '8px 14px', ...muted }}>{tr('logViewer.thisLogHasNoChannels')}</div>}
          {groups.map((g) => {
            const open = !collapsed.has(g.name);
            return (
              <div key={g.name}>
                <button
                  type="button" aria-expanded={open}
                  onClick={() => setCollapsed((s) => { const n = new Set(s); open ? n.add(g.name) : n.delete(g.name); return n; })}
                  style={{ ...btn, border: 'none', background: 'transparent', width: '100%', textAlign: 'left', padding: '6px 14px', fontWeight: 600 }}
                >
                  {open ? '▾' : '▸'} {g.name}
                </button>
                {open && g.channels.map((c) => {
                  const on = sel?.group === g.name && sel.channel.name === c.name;
                  return (
                    <button
                      key={c.name} type="button" aria-pressed={on}
                      onClick={() => setSel({ group: g.name, channel: c })}
                      style={{
                        ...btn, display: 'flex', justifyContent: 'space-between', width: '100%', border: 'none', borderRadius: 0, textAlign: 'left',
                        padding: '5px 14px 5px 30px',
                        background: on ? 'var(--accent-soft, Highlight)' : 'transparent',
                        color: on ? 'var(--accent, HighlightText)' : 'var(--fg, ButtonText)',
                      }}
                    >
                      <span>{c.name}</span>
                      <span style={muted}>{c.unit || c.type} &middot; {file.length(g.name, c.name).toLocaleString('en-US')}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
          {propEntries.length > 0 && (
            <div style={{ marginTop: 'auto', padding: '10px 14px', borderTop: '1px solid var(--border, ButtonBorder)' }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{tr('common.properties')}</div>
              {propEntries.map(([k, v]) => (
                <div key={k} style={{ display: 'flex', gap: 8, fontSize: 12 }}>
                  <span style={muted}>{k}</span><span style={{ marginLeft: 'auto', overflowWrap: 'anywhere' }}>{v}</span>
                </div>
              ))}
            </div>
          )}
        </nav>
        <main style={{ ...box, flex: 1, minWidth: 0, padding: 12, gap: 8 }}>
          {sel ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong>{sel.group} / {sel.channel.name}</strong>
                <span style={muted}>{sel.channel.dt ? tr('logViewer.valuesApart', { count, total: count.toLocaleString('en-US'), dt: sel.channel.dt }) : tr('logViewer.values', { count, total: count.toLocaleString('en-US') })}</span>
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  {numeric && <>
                    <button type="button" style={btn} onClick={() => zoom(0.5)}>{tr('logViewer.zoomIn')}</button>
                    <button type="button" style={btn} onClick={() => zoom(2)}>{tr('logViewer.zoomOut')}</button>
                    <button type="button" style={btn} onClick={reset}>{tr('logViewer.showAll')}</button>
                  </>}
                  <button type="button" style={btn} onClick={exportCsv}>{tr('logViewer.exportCsv')}</button>
                </span>
              </div>
              {error && <div role="alert" style={{ color: 'var(--bad, CanvasText)' }}>{error}</div>}
              {numeric ? (
                <div ref={plotRef} aria-label={tr('logViewer.channelPlot')} style={{ flex: 1, minHeight: 160, minWidth: 0 }} />
              ) : (
                <div style={{ flex: 1, overflow: 'auto', border: '1px solid var(--border, ButtonBorder)', borderRadius: 6, background: 'var(--card, Canvas)' }}>
                  {textRows.map((t, i) => (
                    <div key={i} style={{ display: 'flex', gap: 12, padding: '3px 10px' }}>
                      <span style={{ ...muted, width: 48, textAlign: 'right' }}>{i}</span><span>{t}</span>
                    </div>
                  ))}
                  {count > textRows.length && <div style={{ padding: '6px 10px', ...muted }}>{tr('logViewer.showingTheFirstOfExport', { shown: textRows.length, total: count.toLocaleString('en-US') })}</div>}
                </div>
              )}
              {numeric && <div style={muted}>{tr('logViewer.dragAcrossThePlotTo')}</div>}
            </>
          ) : (
            <div style={muted}>{tr('logViewer.pickAChannelOnThe')}</div>
          )}
        </main>
      </div>
    </div>
  );
}

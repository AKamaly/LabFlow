// Tools > Compare Programs: two programs side by side with their differences outlined, plus a change list.
// Self-contained: the shell passes two documents (for example a git version and the working copy).
import { useMemo, useState } from 'react';
import { describeDiff, diffPrograms, flattenDiagrams, type ChangeKind, type ChangeRow } from '../../shared/model/diff';
import type { Diagram, ProgramDoc } from '../../shared/model/types';
import { FRAME_IN, FRAME_OUT } from '../../shared/model/types';
import './shell-panels.css';
import { t } from '../i18n';

export interface CompareWindowProps {
  /** The older or left program. Removed items are outlined here. */
  a: ProgramDoc;
  /** The newer or right program. Added items are outlined here. */
  b: ProgramDoc;
  labelA?: string;
  labelB?: string;
  onClose?: () => void;
}

type Change = 'added' | 'removed' | 'changed';
interface Selection { kind: ChangeKind; frame: string; id: string }

const NODE_W = 112;
const NODE_H = 44;
const PAD = 24;
const sep = '\u0000';

function statusMaps(rows: ChangeRow[], side: 'a' | 'b'): Map<string, Change> {
  const m = new Map<string, Change>();
  for (const r of rows) {
    if (r.kind === 'connector' || r.kind === 'meta') continue;
    if (r.change === 'added' && side === 'a') continue;
    if (r.change === 'removed' && side === 'b') continue;
    const k = `${r.kind}${sep}${r.frame}${sep}${r.id}`;
    const prev = m.get(k);
    m.set(k, prev && prev !== r.change ? 'changed' : r.change);
  }
  return m;
}

function frameDiagram(doc: ProgramDoc, frame: string): Diagram | undefined {
  return flattenDiagrams(doc).find((d) => d.frame === frame)?.diagram;
}

const sizeOf = (n: { w?: number; h?: number }): { w: number; h: number } => ({ w: n.w ?? NODE_W, h: n.h ?? NODE_H });

function DiagramPane({ doc, other, frame, status, selected, onSelect }: {
  doc: ProgramDoc; other: ProgramDoc; frame: string; status: Map<string, Change>; selected: Selection | null; onSelect: (s: Selection) => void;
}): JSX.Element {
  const mine = frameDiagram(doc, frame);
  const theirs = frameDiagram(other, frame);
  // One viewBox for both panes so the two sides line up.
  const boxes = [...(mine?.nodes ?? []), ...(theirs?.nodes ?? [])].map((n) => ({ x: n.x, y: n.y, ...sizeOf(n) }));
  const minX = Math.min(0, ...boxes.map((r) => r.x)) - PAD;
  const minY = Math.min(0, ...boxes.map((r) => r.y)) - PAD;
  const maxX = Math.max(240, ...boxes.map((r) => r.x + r.w)) + PAD;
  const maxY = Math.max(160, ...boxes.map((r) => r.y + r.h)) + PAD;
  if (!mine) return <div className="lf-cmp-none">{t('compareWindow.thisFrameDoesNotExist')}</div>;
  const centers = new Map(mine.nodes.map((n) => [n.id, { x: n.x + sizeOf(n).w / 2, y: n.y + sizeOf(n).h / 2 }]));
  centers.set(FRAME_IN, { x: minX + 8, y: (minY + maxY) / 2 });
  centers.set(FRAME_OUT, { x: maxX - 8, y: (minY + maxY) / 2 });
  const st = (kind: ChangeKind, id: string): Change | undefined => status.get(`${kind}${sep}${frame}${sep}${id}`);
  const isSel = (kind: ChangeKind, id: string): boolean => !!selected && selected.kind === kind && selected.frame === frame && selected.id === id;
  return (
    <svg className="lf-cmp-canvas" viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} preserveAspectRatio="xMidYMid meet" role="img"
      aria-label={t('common.diagram')}>
      {mine.wires.map((w) => {
        const p = centers.get(w.from.node);
        const q = centers.get(w.to.node);
        if (!p || !q) return null;
        return <line key={w.id} className="lf-cmp-wire" data-change={st('wire', w.id)} x1={p.x} y1={p.y} x2={q.x} y2={q.y}
          onClick={() => onSelect({ kind: 'wire', frame, id: w.id })} data-selected={isSel('wire', w.id)} />;
      })}
      {mine.nodes.map((n) => {
        const { w, h } = sizeOf(n);
        return (
          <g key={n.id} data-testid={`node-${n.id}`} onClick={() => onSelect({ kind: 'node', frame, id: n.id })} style={{ cursor: 'pointer' }}>
            <rect className="lf-cmp-shape" data-change={st('node', n.id)} data-selected={isSel('node', n.id)} x={n.x} y={n.y} width={w} height={h} rx={8} />
            <text className="lf-cmp-text" x={n.x + 8} y={n.y + 18}>{n.label ?? n.kind}</text>
            <text className="lf-cmp-sub" x={n.x + 8} y={n.y + 33}>{n.label ? n.kind : n.id}</text>
          </g>
        );
      })}
      {mine.notes.map((n) => (
        <g key={n.id} onClick={() => onSelect({ kind: 'note', frame, id: n.id })} style={{ cursor: 'pointer' }}>
          <rect className="lf-cmp-shape" data-change={st('note', n.id)} data-selected={isSel('note', n.id)} x={n.x} y={n.y} width={NODE_W} height={28} rx={4} />
          <text className="lf-cmp-text" x={n.x + 8} y={n.y + 18}>{n.text.slice(0, 16)}</text>
        </g>
      ))}
    </svg>
  );
}

function PanelPane({ doc, other, status, selected, onSelect }: {
  doc: ProgramDoc; other: ProgramDoc; status: Map<string, Change>; selected: Selection | null; onSelect: (s: Selection) => void;
}): JSX.Element {
  const width = Math.max(doc.panel.width, other.panel.width);
  const height = Math.max(doc.panel.height, other.panel.height);
  return (
    <svg className="lf-cmp-canvas" viewBox={`-8 -8 ${width + 16} ${height + 16}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={t('common.panel')}>
      <rect className="lf-cmp-shape" x={0} y={0} width={doc.panel.width} height={doc.panel.height} rx={4} style={{ fill: 'none' }} />
      {doc.panel.items.map((p) => (
        <g key={p.id} data-testid={`item-${p.id}`} onClick={() => onSelect({ kind: 'panel', frame: '', id: p.id })} style={{ cursor: 'pointer' }}>
          <rect className="lf-cmp-shape" data-change={status.get(`panel${sep}${sep}${p.id}`)}
            data-selected={!!selected && selected.kind === 'panel' && selected.id === p.id} x={p.x} y={p.y} width={p.w} height={p.h} rx={6} />
          <text className="lf-cmp-text" x={p.x + 8} y={p.y + Math.min(p.h - 6, 18)}>{p.label}</text>
          <text className="lf-cmp-sub" x={p.x + 8} y={p.y + p.h - 6}>{p.role} {p.kind}</text>
        </g>
      ))}
    </svg>
  );
}

export function CompareWindow({ a, b, labelA = t('compareWindow.before'), labelB = t('compareWindow.after'), onClose }: CompareWindowProps): JSX.Element {
  const diff = useMemo(() => diffPrograms(a, b), [a, b]);
  const rows = useMemo(() => describeDiff(diff), [diff]);
  const statusA = useMemo(() => statusMaps(rows, 'a'), [rows]);
  const statusB = useMemo(() => statusMaps(rows, 'b'), [rows]);
  const frames = useMemo(() => [...new Set([...flattenDiagrams(a), ...flattenDiagrams(b)].map((d) => d.frame))], [a, b]);
  const [view, setView] = useState<'diagram' | 'panel'>('diagram');
  const [frame, setFrame] = useState('');
  const [selected, setSelected] = useState<Selection | null>(null);

  const select = (s: Selection): void => {
    setSelected(s);
    if (s.kind === 'panel') setView('panel');
    else if (s.kind === 'node' || s.kind === 'wire' || s.kind === 'note') { setView('diagram'); setFrame(s.frame); }
  };
  const rowSelected = (r: ChangeRow): boolean => !!selected && r.kind === selected.kind && r.id === selected.id && r.frame === selected.frame;
  const summary = rows.length === 0 ? t('compareWindow.noDifferences') : t('compareWindow.changeCount', { count: rows.length });
  const pane = (doc: ProgramDoc, other: ProgramDoc, status: Map<string, Change>, label: string, name: string): JSX.Element => (
    <div className="lf-cmp-pane" data-testid={`pane-${name}`}>
      <div className="lf-cmp-pane-label">{label}: {doc.name}</div>
      {view === 'diagram'
        ? <DiagramPane doc={doc} other={other} frame={frame} status={status} selected={selected} onSelect={select} />
        : <PanelPane doc={doc} other={other} status={status} selected={selected} onSelect={select} />}
    </div>
  );

  return (
    <div className="lf-cmp" data-testid="compare-window">
      <div className="lf-cmp-head">
        <span className="lf-cmp-title">{t('compareWindow.comparePrograms')}</span>
        <span className="lf-cmp-summary">{summary}</span>
        <span className="lf-cmp-spacer" />
        {view === 'diagram' && frames.length > 1 && (
          <select className="lf-cmp-select" aria-label={t('compareWindow.frame')} value={frame} onChange={(e) => setFrame(e.target.value)}>
            {frames.map((f) => <option key={f} value={f}>{f === '' ? t('compareWindow.mainDiagram') : t('compareWindow.frame2', { f })}</option>)}
          </select>
        )}
        <div className="lf-seg" role="group" aria-label={t('common.view')}>
          <button type="button" aria-pressed={view === 'diagram'} onClick={() => setView('diagram')}>{t('common.diagram')}</button>
          <button type="button" aria-pressed={view === 'panel'} onClick={() => setView('panel')}>{t('common.panel')}</button>
        </div>
        {onClose && <button type="button" className="lf-cmp-btn" onClick={onClose}>{t('common.close')}</button>}
      </div>
      <div className="lf-cmp-body">
        <div className="lf-cmp-panes">
          {pane(a, b, statusA, labelA, 'a')}
          {pane(b, a, statusB, labelB, 'b')}
        </div>
        <div className="lf-cmp-list" aria-label={t('compareWindow.changes')}>
          {rows.length === 0 ? <div className="lf-cmp-none">{t('compareWindow.theTwoProgramsAreThe')}</div> : (
            <ul>
              {rows.map((r) => (
                <li key={r.key} data-selected={rowSelected(r)} onClick={() => select({ kind: r.kind, frame: r.frame, id: r.id })}>
                  <span className="lf-cmp-dot" data-change={r.change} />
                  <span>{r.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

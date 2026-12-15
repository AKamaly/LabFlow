// The event structure's frame header: frame switching, the "<item> : <event>" rows of the shown frame,
// and an Edit Events dialog of our own design.
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FrameEvent, FrameEventType, PanelItem } from '../../shared/model/types';
import { EVENT_TYPE_LABELS, eventTypesFor } from './event-frames';
import { t as tr } from '../i18n';
import { portalHost } from '../shell/realms';

export interface EventFrameHeaderProps {
  rows: string[];
  index: number;
  count: number;
  readOnly: boolean;
  onPrev(): void;
  onNext(): void;
  onMenu(e: React.MouseEvent): void;
  onEdit(): void;
}

export function EventFrameHeader(p: EventFrameHeaderProps): JSX.Element {
  return (
    <div className="lf-event-header lf-struct-drag" onContextMenu={p.onMenu}>
      <button className="nodrag" title={tr('common.previousFrame')} onClick={p.onPrev}>◀</button>
      <div className="lf-event-rows nodrag" title={p.readOnly ? undefined : tr('eventFrameHeader.doubleClickToEditThe')}
        onDoubleClick={() => !p.readOnly && p.onEdit()}>
        <span className="lf-event-index">[{p.index}]</span>
        {p.rows.map((r, i) => <div key={i} className="lf-event-row">{r}</div>)}
      </div>
      <button className="nodrag" title={tr('common.nextFrame')} onClick={p.onNext}>▶</button>
      <button className="nodrag" title={tr('common.frameMenu')} onClick={p.onMenu}>▾</button>
    </div>
  );
}

export interface EditEventsProps {
  items: PanelItem[];
  events: FrameEvent[];
  isTimeout: boolean;
  onDone(result: { events: FrameEvent[]; isTimeout: boolean } | null): void;
}

/** A small modal: the events this frame handles, one per row, plus the timeout switch. */
export function EditEventsDialog({ items, events, isTimeout, onDone }: EditEventsProps): JSX.Element {
  const byId = new Map(items.map((i) => [i.id, i]));
  const [rows, setRows] = useState<FrameEvent[]>(events.filter((e) => e.type !== 'user'));
  const [timeout, setTimeoutOn] = useState(isTimeout);
  const user = events.filter((e) => e.type === 'user');
  const sources = [{ id: 'panel', label: tr('common.panel') }, ...items.filter((i) => i.kind !== 'label').map((i) => ({ id: i.id, label: i.label }))];
  const [src, setSrc] = useState(sources[1]?.id ?? 'panel');
  const types = eventTypesFor(src, byId);
  const [type, setType] = useState<FrameEventType>(types[0] ?? 'mouseDown');
  const has = (e: FrameEvent) => rows.some((r) => r.source === e.source && r.type === e.type);
  const add = () => {
    const t = types.includes(type) ? type : types[0];
    if (t && !has({ source: src, type: t })) setRows([...rows, { source: src, type: t }]);
  };
  const anchor = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setHost(portalHost(anchor.current)), []);
  // In a portal: the diagram's wires and child nodes draw above anything inside the structure.
  return (<><span ref={anchor} hidden />{host ? createPortal(
    <div className="lf-ev-backdrop nodrag nowheel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="lf-ev-dialog" role="dialog" aria-label={tr('eventFrameHeader.editEvents')}>
        <h3>{tr('eventFrameHeader.editEvents')}</h3>
        <p className="lf-ev-muted">{tr('eventFrameHeader.thisFrameRunsWhenAny')}</p>
        <ul className="lf-event-list">
          {rows.map((r, i) => (
            <li key={`${r.source}:${r.type}`}>
              <span>{r.source === 'panel' ? tr('common.panel') : byId.get(r.source)?.label ?? r.source} : {EVENT_TYPE_LABELS[r.type]}</span>
              <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{tr('common.remove')}</button>
            </li>
          ))}
          {user.map((u) => <li key={`u:${u.source}`} className="lf-ev-muted">{tr('eventFrameHeader.kept', { source: u.source, user: EVENT_TYPE_LABELS.user })}</li>)}
          {rows.length === 0 && user.length === 0 ? <li className="lf-ev-muted">{tr('eventFrameHeader.noEventsYet')}</li> : null}
        </ul>
        <div className="lf-event-add">
          <select aria-label={tr('eventFrameHeader.source')} value={src} onChange={(e) => {
            setSrc(e.target.value);
            setType(eventTypesFor(e.target.value, byId)[0] ?? 'mouseDown');
          }}>
            {sources.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <select aria-label={tr('eventFrameHeader.event')} value={type} onChange={(e) => setType(e.target.value as FrameEventType)}>
            {types.map((t) => <option key={t} value={t}>{EVENT_TYPE_LABELS[t]}</option>)}
          </select>
          <button type="button" onClick={add}>{tr('common.add2')}</button>
        </div>
        <label className="lf-event-timeout">
          <input type="checkbox" checked={timeout} onChange={(e) => setTimeoutOn(e.target.checked)} />{' '}{tr('eventFrameHeader.alsoRunOnTimeout')}
        </label>
        <div className="lf-ev-actions">
          <button type="button" onClick={() => onDone(null)}>{tr('common.cancel')}</button>
          <button type="button" className="primary" onClick={() => onDone({ events: [...rows, ...user], isTimeout: timeout })}>{tr('common.ok')}</button>
        </div>
      </div>
    </div>,
    host,
  ) : null}</>);
}

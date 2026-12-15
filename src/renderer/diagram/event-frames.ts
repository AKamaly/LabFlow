// Event structure frames in the editor: header rows, the events a panel offers, and the frame's data ports.
import type { FrameEvent, FrameEventType, PanelItem } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { t as tr } from '../i18n';

export const EVENT_TYPE_LABELS: Record<FrameEventType, string> = {
  valueChange: tr('eventFrames.valueChange'), mouseDown: tr('eventFrames.mouseDown'), keyDown: tr('eventFrames.keyDown'), panelClose: tr('eventFrames.panelClose'), user: tr('eventFrames.userEvent'),
};

/** One row per handled event: "<item> : <event>". The timeout frame reads "Timeout". */
export function eventFrameRows(f: { events?: FrameEvent[]; isTimeout?: boolean }, items: ReadonlyMap<string, PanelItem>): string[] {
  const rows = (f.events ?? []).map((e) => {
    const who = e.source === 'panel' ? tr('common.panel') : items.get(e.source)?.label ?? e.source;
    return `${who} : ${EVENT_TYPE_LABELS[e.type] ?? e.type}`;
  });
  if (f.isTimeout) rows.unshift(tr('eventFrames.timeout'));
  return rows.length ? rows : [tr('eventFrames.noEvents')];
}

/** The events the Edit Events dialog offers for a source. */
export function eventTypesFor(source: string, items: ReadonlyMap<string, PanelItem>): FrameEventType[] {
  if (source === 'panel') return ['panelClose', 'mouseDown', 'keyDown'];
  const item = items.get(source);
  if (!item) return [];
  return item.role === 'control' && item.kind !== 'label' ? ['valueChange', 'mouseDown', 'keyDown'] : ['mouseDown', 'keyDown'];
}

/** The `@in` data ports a frame offers, with their types (old/new only when every handled item has one type). */
export function eventDataPorts(f: { events?: FrameEvent[]; isTimeout?: boolean }, items: ReadonlyMap<string, PanelItem>):
  { id: string; label: string; type: DataType | undefined }[] {
  const str: DataType = { k: 'string' };
  const out: { id: string; label: string; type: DataType | undefined }[] = [
    { id: 'source', label: tr('eventFrames.source'), type: str }, { id: 'type', label: tr('eventFrames.type'), type: str },
  ];
  const panelEvents = (f.events ?? []).filter((e) => e.type !== 'user');
  if (panelEvents.length) {
    const types = panelEvents.flatMap((e) => (e.source === 'panel' ? [] : items.get(e.source) ? [items.get(e.source)!.type] : []));
    const same = types.length === 0 ? { k: 'void' } as DataType
      : types.every((t) => JSON.stringify(t) === JSON.stringify(types[0])) ? types[0] : undefined;
    out.push({ id: 'old', label: tr('eventFrames.old'), type: same }, { id: 'new', label: tr('eventFrames.new'), type: same });
  }
  if ((f.events ?? []).some((e) => e.type === 'keyDown')) out.push({ id: 'key', label: tr('eventFrames.key'), type: str });
  if ((f.events ?? []).some((e) => e.type === 'user')) out.push({ id: 'data', label: tr('eventFrames.data'), type: undefined });
  return out;
}

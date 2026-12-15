// Panel events for the event structure, compile side. compile.ts's buildEvent (the event structure core) calls these for every frame event that is not a user event.
import type { FrameEvent, PanelItem } from '../../shared/model/types';
import { typeEquals, type DataType } from '../../shared/types/datatype';

export const PANEL_SOURCE = 'panel';
export const MIXED_OLD_NEW = 'An event frame that handles items of different types cannot use Old/New';

const ITEM_TYPES = ['valueChange', 'mouseDown', 'keyDown'];
const PANEL_TYPES = ['panelClose', 'mouseDown', 'keyDown'];

export function eventKey(source: string, type: string): string {
  return `${source}\u0000${type}`;
}

/** "Speed : valueChange", "Panel : panelClose". */
export function eventName(e: FrameEvent, items: ReadonlyMap<string, PanelItem>): string {
  const who = e.source === PANEL_SOURCE ? 'Panel' : items.get(e.source)?.label ?? e.source;
  return `${who} : ${e.type}`;
}

/** Why a panel event cannot be handled, or null. Also returns the item, whose type Old/New carry. */
export function checkPanelEvent(e: FrameEvent, items: ReadonlyMap<string, PanelItem>): { problem: string | null; item?: PanelItem } {
  if (e.source === PANEL_SOURCE) {
    return { problem: PANEL_TYPES.includes(e.type) ? null : `the panel has no ${e.type} event.` };
  }
  const item = items.get(e.source);
  if (!item) return { problem: `it handles an event of panel item "${e.source}", which does not exist.` };
  if (!ITEM_TYPES.includes(e.type)) return { problem: `${item.label} has no ${e.type} event. Only the panel closes.`, item };
  if (e.type === 'valueChange' && (item.role !== 'control' || item.kind === 'label')) {
    return { problem: `${item.label} is not a control, so its value never changes from the panel.`, item };
  }
  return { problem: null, item };
}

/** The type Old/New carry for a frame: the one item type, void when no item is handled, 'mixed' when types differ. */
export function oldNewType(types: DataType[]): DataType | 'mixed' {
  if (!types.length) return { k: 'void' };
  return types.every((t) => typeEquals(t, types[0])) ? types[0] : 'mixed';
}

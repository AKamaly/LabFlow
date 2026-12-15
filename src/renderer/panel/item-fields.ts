// What the Inspector shows for a panel item's props, and the patch an edit makes. Kind-specific props come first,
// then the layout props every item has (anchors, scale with pane, drawing order), then any other props as they are.
// Edits keep the item consistent: an enum or tab control's type follows its captions, a listbox or tree's type follows
// whether it takes several rows, and a ring keeps one number per caption.
import { defaultValue, type DataType } from '../../shared/types/datatype';
import type { PanelItem } from '../../shared/model/types';
import { ANCHORS_X, ANCHORS_Y } from './layout';
import { textList, textRows } from './controls/lists';

/** Same shape as the Inspector's Field, less the label (the Inspector words the key). */
export interface ItemField { key: string; control: 'text' | 'number' | 'bool' | 'select' | 'list' | 'json'; options?: string[] }

const sel = (key: string, options: string[]): ItemField => ({ key, control: 'select', options });
const list = (key: string): ItemField => ({ key, control: 'list' });
const bool = (key: string): ItemField => ({ key, control: 'bool' });

/** Cells of a multicolumn listbox row, as one line of text in the Inspector. */
export const CELL_SEPARATOR = ' | ';

function kindFields(item: PanelItem): ItemField[] {
  switch (item.kind) {
    case 'enum': return [list('items'), sel('style', ['ring', 'menu'])];
    case 'ring': return [list('items'), list('values'), sel('style', ['ring', 'menu'])];
    case 'tab': return [list('items')];
    case 'listbox': return [list('items'), bool('multi')];
    case 'multicolumnListbox': return [list('items'), list('headers'), bool('showHeader'), bool('multi')];
    case 'tree': return [list('items'), bool('multi')];
    case 'label': return [sel('shape', ['text', 'rect', 'roundRect', 'ellipse', 'line', 'frame'])];
    case 'slider': return [sel('orientation', ['horizontal', 'vertical']), sel('style', ['slider', 'fill'])];
    case 'gauge': return [sel('style', ['gauge', 'knob'])];
    default: return [];
  }
}

const LAYOUT: ItemField[] = [sel('anchorX', ANCHORS_X), sel('anchorY', ANCHORS_Y), bool('scaleWithPane'), { key: 'z', control: 'number' }];
/** Props the editor keeps by itself (which tab page an item sits on). */
const HIDDEN = new Set(['parent', 'page']);

function genericField(key: string, v: unknown): ItemField {
  const control: ItemField['control'] = typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? 'text'
    : Array.isArray(v) && v.every((x) => typeof x === 'string') ? 'list' : 'json';
  return { key, control };
}

export function panelItemFields(item: PanelItem): ItemField[] {
  const own = kindFields(item);
  const taken = new Set([...own, ...LAYOUT].map((f) => f.key));
  const rest = Object.entries(item.props).filter(([k]) => !taken.has(k) && !HIDDEN.has(k)).map(([k, v]) => genericField(k, v));
  return [...own, ...rest, ...LAYOUT];
}

/** The value the Inspector edits for a key: rows of cells become lines, numbers become text in a list. */
export function fieldValue(item: PanelItem, key: string): unknown {
  const v = item.props[key];
  if (key === 'items' && item.kind === 'multicolumnListbox') return textRows(v).map((r) => r.join(CELL_SEPARATOR));
  if (key === 'items' && (item.kind === 'enum' || item.kind === 'tab') && v === undefined && item.type.k === 'enum') return [...item.type.items];
  if (key === 'values' && Array.isArray(v)) return v.map(String);
  if (key === 'values' && item.kind === 'ring') return textList(item.props['items']).map((_, i) => String(i));
  return v;
}

const multiType = (kind: string, multi: boolean): DataType => {
  const one: DataType = kind === 'tree' ? { k: 'string' } : { k: 'i32' };
  return multi ? { k: 'array', of: one } : one;
};

/** The updatePanelItem patch for an Inspector edit of one prop. */
export function propPatch(item: PanelItem, key: string, raw: unknown): Partial<Omit<PanelItem, 'id'>> {
  let v = raw;
  if (key === 'items' && item.kind === 'multicolumnListbox') v = textList(raw).map((line) => line.split('|').map((c) => c.trim()));
  if (key === 'values') v = textList(raw).map((s, i) => (s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : i));
  const props: Record<string, unknown> = { ...item.props, [key]: v };
  const patch: Partial<Omit<PanelItem, 'id'>> = { props };

  if (key === 'items' && item.type.k === 'enum') {
    const items = textList(v);
    patch.type = { k: 'enum', items };
    const n = typeof item.value === 'number' ? item.value : 0;
    if (n >= items.length) patch.value = 0;
  }
  if (key === 'items' && item.kind === 'ring') {
    // One number per caption: keep the ones there are, number new captions on from the largest.
    const old = Array.isArray(item.props['values']) ? (item.props['values'] as unknown[]) : [];
    const kept = textList(v).map((_, i) => (typeof old[i] === 'number' ? (old[i] as number) : undefined));
    let next = Math.max(-1, ...kept.filter((x): x is number => x !== undefined)) + 1;
    props['values'] = kept.map((x) => (x === undefined ? next++ : x));
  }
  if (key === 'multi' && (item.kind === 'listbox' || item.kind === 'multicolumnListbox' || item.kind === 'tree')) {
    const type = multiType(item.kind, v === true);
    patch.type = type;
    patch.value = defaultValue(type);
  }
  return patch;
}

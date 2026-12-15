// Pure helpers for the ring, listbox, multicolumn listbox, tree and tab controls (kept apart so tests need no DOM).
import type { PanelItem } from '../../../shared/model/types';

export const textList = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x ?? '')) : []);
export const textRows = (v: unknown): string[][] =>
  Array.isArray(v) ? v.map((r) => (Array.isArray(r) ? r.map((x) => String(x ?? '')) : [String(r ?? '')])) : [];

/** The captions of an enum or tab control: props.items when present, else the enum type's items. */
export function choicesOf(item: PanelItem): string[] {
  if (Array.isArray(item.props['items'])) return textList(item.props['items']);
  return item.type.k === 'enum' ? [...item.type.items] : [];
}

// ---- Ring ------------------------------------------------------------------------------------------------------

/** The number item i of a ring stands for: props.values[i], or i. */
export function ringValueAt(item: PanelItem, i: number): number {
  const values = item.props['values'];
  const v = Array.isArray(values) ? values[i] : undefined;
  return typeof v === 'number' && Number.isFinite(v) ? v : i;
}

/** The item a ring value picks, or -1 when no item has that value. */
export function ringIndexOf(item: PanelItem, value: unknown): number {
  const n = typeof value === 'number' ? value : Number.NaN;
  const count = textList(item.props['items']).length;
  for (let i = 0; i < count; i++) if (ringValueAt(item, i) === n) return i;
  return -1;
}

// ---- Listbox and multicolumn listbox ---------------------------------------------------------------------------

/** True when the item takes several rows (or tags): its type is an array. */
export const isMulti = (item: PanelItem): boolean => item.type.k === 'array';

/** The selected rows of a listbox value: one row (-1 for none) or a list of rows. */
export function selectedRows(value: unknown, multi: boolean): number[] {
  if (multi) return Array.isArray(value) ? value.filter((x): x is number => typeof x === 'number' && Number.isInteger(x)) : [];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? [value] : [];
}

export interface PickMods { toggle?: boolean; range?: boolean }

/**
 * The selection after a click on row `i`: a plain click picks that row only; with several allowed, Cmd or Ctrl
 * (`toggle`) adds or removes it, and Shift (`range`) takes every row from `anchor` to it.
 */
export function pickRows(current: readonly number[], i: number, multi: boolean, mods: PickMods = {}, anchor?: number): number[] {
  if (!multi) return [i];
  if (mods.range && anchor !== undefined) {
    const [a, b] = anchor <= i ? [anchor, i] : [i, anchor];
    return Array.from({ length: b - a + 1 }, (_, k) => a + k);
  }
  if (mods.toggle) return current.includes(i) ? current.filter((x) => x !== i) : [...current, i].sort((a, b) => a - b);
  return [i];
}

// ---- Tree ------------------------------------------------------------------------------------------------------

export interface TreeRow { tag: string; text: string; depth: number; hasChildren: boolean }

/** Splits an item path into its parts. Empty parts are dropped, so 'A//B' is 'A/B'. */
const partsOf = (path: string): string[] => path.split('/').map((s) => s.trim()).filter(Boolean);

/**
 * Tree rows from item paths, parents before children in first-seen order. A path's parents need not be listed:
 * 'A/B' alone gives the rows A and A/B. The tag of a row is its full path.
 */
export function treeRows(paths: readonly string[]): TreeRow[] {
  const order: string[] = [];
  const kids = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const p of paths) {
    const parts = partsOf(p);
    for (let d = 1; d <= parts.length; d++) {
      const tag = parts.slice(0, d).join('/');
      if (seen.has(tag)) continue;
      seen.add(tag);
      const parent = parts.slice(0, d - 1).join('/');
      if (!kids.has(parent)) kids.set(parent, []);
      kids.get(parent)!.push(tag);
      order.push(tag);
    }
  }
  const out: TreeRow[] = [];
  const walk = (parent: string, depth: number) => {
    for (const tag of kids.get(parent) ?? []) {
      out.push({ tag, text: tag.slice(tag.lastIndexOf('/') + 1), depth, hasChildren: kids.has(tag) });
      walk(tag, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

/** The rows a reader sees: none below a collapsed row. */
export function visibleTreeRows(rows: readonly TreeRow[], collapsed: ReadonlySet<string>): TreeRow[] {
  return rows.filter((r) => {
    const parts = r.tag.split('/');
    for (let d = 1; d < parts.length; d++) if (collapsed.has(parts.slice(0, d).join('/'))) return false;
    return true;
  });
}

/** The selected tags of a tree value: one tag ('' for none) or a list of tags. */
export function selectedTags(value: unknown, multi: boolean): string[] {
  if (multi) return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
  return typeof value === 'string' && value ? [value] : [];
}

// ---- Tab control -----------------------------------------------------------------------------------------------

/** The page a tab value shows, inside the page range. */
export function pageIndex(value: unknown, pages: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return pages <= 0 ? 0 : Math.min(pages - 1, Math.max(0, n));
}

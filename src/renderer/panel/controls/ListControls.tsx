// Ring, listbox, multicolumn listbox, tree and tab control renderers. The data rules are in lists.ts.
import { useRef, useState } from 'react';
import { t } from '../../i18n';
import {
  choicesOf, isMulti, pageIndex, pickRows, ringIndexOf, ringValueAt, selectedRows, selectedTags, textList, textRows,
  treeRows, visibleTreeRows,
} from './lists';
import { num, prop, type ControlProps } from './types';

/** A text ring: each caption stands for a number (props.values), and the value is that number. */
export function RingControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const items = textList(item.props['items']);
  const idx = ringIndexOf(item, value);
  return (
    <select
      className="lf-ctl lf-select" data-style={prop(item, 'style', 'ring')} aria-label={item.label} value={idx}
      disabled={!interactive || item.role === 'indicator'} onChange={(e) => onChange(ringValueAt(item, Number(e.target.value)))}
    >
      {idx < 0 ? <option value={-1}>{t('listControls.noMatch', { value: num(value) })}</option> : null}
      {items.map((s, i) => <option key={i} value={i}>{s}</option>)}
    </select>
  );
}

function useAnchor() {
  return useRef<number | undefined>(undefined);
}

/** Moves a one-row selection with the arrow keys, Home and End. */
function keyRow(e: React.KeyboardEvent, cur: number, count: number): number | null {
  if (!count) return null;
  if (e.key === 'ArrowDown') return Math.min(count - 1, cur + 1);
  if (e.key === 'ArrowUp') return Math.max(0, cur < 0 ? 0 : cur - 1);
  if (e.key === 'Home') return 0;
  if (e.key === 'End') return count - 1;
  return null;
}

/** A listbox: rows of text. The value is the selected row, or with several allowed, the selected rows. */
export function ListboxControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const items = textList(item.props['items']);
  return (
    <RowList
      item={item} value={value} interactive={interactive} onChange={onChange} count={items.length}
      row={(i) => ({ label: items[i], cells: [items[i]] })}
    />
  );
}

/** A multicolumn listbox: rows of cells under an optional header row. The value is as for a listbox. */
export function MulticolumnListboxControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const rows = textRows(item.props['items']);
  const headers = textList(item.props['headers']);
  const cols = Math.max(1, headers.length, ...rows.map((r) => r.length));
  const showHeader = item.props['showHeader'] !== false;
  return (
    <RowList
      item={item} value={value} interactive={interactive} onChange={onChange} count={rows.length} cols={cols}
      header={showHeader ? Array.from({ length: cols }, (_, c) => headers[c] ?? '') : undefined}
      row={(i) => ({ label: rows[i].join(', '), cells: Array.from({ length: cols }, (_, c) => rows[i][c] ?? '') })}
    />
  );
}

function RowList({ item, value, interactive, onChange, count, row, cols = 1, header }: Pick<ControlProps, 'item' | 'value' | 'interactive' | 'onChange'> & {
  count: number; row(i: number): { label: string; cells: string[] }; cols?: number; header?: string[];
}): JSX.Element {
  const multi = isMulti(item);
  const editable = interactive && item.role === 'control';
  const sel = selectedRows(value, multi);
  const anchor = useAnchor();
  const pick = (i: number, e: React.MouseEvent) => {
    if (!editable) return;
    const next = pickRows(sel, i, multi, { toggle: e.metaKey || e.ctrlKey, range: e.shiftKey }, anchor.current);
    if (!e.shiftKey) anchor.current = i;
    onChange(multi ? next : next[0]);
  };
  const grid = { '--lf-cols': cols } as React.CSSProperties;
  return (
    <div className="lf-ctl lf-listbox" data-kind={item.kind}>
      {header ? (
        <div className="lf-list-head" style={grid} aria-hidden="true">
          {header.map((h, c) => <span key={c} className="lf-list-cell">{h}</span>)}
        </div>
      ) : null}
      <div
        className="lf-list-rows" role="listbox" aria-label={item.label} aria-multiselectable={multi || undefined}
        aria-disabled={!editable || undefined} tabIndex={0}
        onKeyDown={(e) => {
          if (!editable || multi) return;
          const next = keyRow(e, sel[0] ?? -1, count);
          if (next !== null) {
            e.preventDefault();
            e.stopPropagation();
            onChange(next);
          }
        }}
      >
        {Array.from({ length: count }, (_, i) => {
          const r = row(i);
          return (
            <div
              key={i} role="option" aria-selected={sel.includes(i)} aria-label={r.label} className="lf-list-row" style={grid}
              onClick={(e) => pick(i, e)}
            >
              {r.cells.map((c, k) => <span key={k} className="lf-list-cell">{c}</span>)}
            </div>
          );
        })}
        {count === 0 ? <div className="lf-empty">{t('arrayControl.empty')}</div> : null}
      </div>
    </div>
  );
}

/** A tree: items given as paths, each path its tag. The value is the selected tag, or the selected tags. */
export function TreeControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const rows = treeRows(textList(item.props['items']));
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const shown = visibleTreeRows(rows, collapsed);
  const multi = isMulti(item);
  const editable = interactive && item.role === 'control';
  const sel = selectedTags(value, multi);
  const toggle = (tag: string) => setCollapsed((c) => {
    const n = new Set(c);
    if (n.has(tag)) n.delete(tag);
    else n.add(tag);
    return n;
  });
  const pick = (tag: string, e: React.MouseEvent) => {
    if (!editable) return;
    if (!multi) onChange(tag);
    else if (e.metaKey || e.ctrlKey) onChange(sel.includes(tag) ? sel.filter((x) => x !== tag) : [...sel, tag]);
    else onChange([tag]);
  };
  return (
    <div
      className="lf-ctl lf-listbox lf-tree" role="tree" aria-label={item.label} aria-multiselectable={multi || undefined} tabIndex={0}
      onKeyDown={(e) => {
        if (!editable || multi) return;
        const at = shown.findIndex((r) => r.tag === sel[0]);
        const next = keyRow(e, at, shown.length);
        if (next !== null) {
          e.preventDefault();
          e.stopPropagation();
          onChange(shown[next].tag);
        }
      }}
    >
      {shown.map((r) => (
        <div
          key={r.tag} role="treeitem" aria-level={r.depth + 1} aria-selected={sel.includes(r.tag)}
          aria-expanded={r.hasChildren ? !collapsed.has(r.tag) : undefined} aria-label={r.text}
          className="lf-list-row lf-tree-row" style={{ paddingLeft: 4 + r.depth * 14 }} onClick={(e) => pick(r.tag, e)}
        >
          {r.hasChildren ? (
            <button
              type="button" className="lf-tree-twist" data-open={!collapsed.has(r.tag)}
              aria-label={collapsed.has(r.tag) ? t('listControls.expand', { name: r.text }) : t('listControls.collapse', { name: r.text })}
              onClick={(e) => {
                e.stopPropagation();
                toggle(r.tag);
              }}
            />
          ) : <span className="lf-tree-leaf" />}
          <span className="lf-list-cell">{r.text}</span>
        </div>
      ))}
      {rows.length === 0 ? <div className="lf-empty">{t('arrayControl.empty')}</div> : null}
    </div>
  );
}

/**
 * A tab control: a row of page captions over a page area. The items on each page are separate panel items (props.parent
 * and props.page); the editor shows only the ones on the page this control shows. The value is the shown page.
 */
export function TabControl({ item, value, interactive, onChange, onView }: ControlProps): JSX.Element {
  const pages = choicesOf(item);
  const page = pageIndex(value, pages.length);
  const live = interactive && item.role === 'control';
  return (
    <div className="lf-ctl lf-tabctl">
      <div className="lf-tab-head" role="tablist" aria-label={item.label}>
        {pages.map((caption, i) => (
          <button
            key={i} type="button" role="tab" aria-selected={i === page} className="lf-tab-cap"
            disabled={!live && !onView}
            onClick={() => (live ? onChange(i) : onView?.(i))}
          >
            {caption}
          </button>
        ))}
      </div>
      <div className="lf-tab-page" role="tabpanel" aria-label={pages[page] ?? item.label} />
    </div>
  );
}

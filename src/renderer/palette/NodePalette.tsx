import { useMemo, useState } from 'react';
import { CATEGORIES } from '../../engine/registry';
import { ENTRY_MIME } from './dnd';
import './palette.css';
import { searchCatalog, type CatalogEntry } from './search';
import { nodePaletteOrder } from './catalog';
import { categoryLabel, t } from '../i18n';

export interface NodePaletteProps {
  /** Nodes and subprograms. Controls belong to the Control Palette. */
  entries: CatalogEntry[];
  /** Click or double-click: place at the last pointer position. Dragging onto the diagram places at the drop point. */
  onPick(entry: CatalogEntry): void;
  onClose?(): void;
}

export function NodePalette({ entries, onPick, onClose }: NodePaletteProps): JSX.Element {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const groups = useMemo(() => {
    const m = new Map<string, CatalogEntry[]>();
    for (const e of query.trim() ? searchCatalog(query, entries) : [...entries].sort((a, b) => a.title.localeCompare(b.title))) {
      const g = m.get(e.category) ?? [];
      g.push(e);
      m.set(e.category, g);
    }
    const order = nodePaletteOrder(CATEGORIES as string[]);
    return [...m.entries()].sort((a, b) => rank(order, a[0]) - rank(order, b[0]));
  }, [entries, query]);

  return (
    <aside className="lf-pal" aria-label={t('nodePalette.nodePalette')} data-testid="node-palette">
      <header className="lf-pal-head">
        <strong>{t('nodePalette.nodes')}</strong>
        {onClose ? <button type="button" className="lf-pal-x" onClick={onClose} aria-label={t('nodePalette.closeNodePalette')}>{t('common.close')}</button> : null}
      </header>
      <input className="lf-pal-search" placeholder={t('common.search')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('nodePalette.searchNodes')} />
      <div className="lf-pal-scroll">
        {groups.map(([cat, list]) => {
          const isOpen = query.trim() ? true : (open[cat] ?? true);
          return (
            <section key={cat}>
              <button type="button" className="lf-pal-cat" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [cat]: !isOpen }))}>
                <span className="lf-pal-chev" data-open={isOpen} />{categoryLabel(cat)}<span className="lf-pal-count">{list.length}</span>
              </button>
              {isOpen ? (
                <ul className="lf-pal-items">
                  {list.map((e) => (
                    <li
                      key={e.id} draggable data-kind={e.kind} title={e.title}
                      onDragStart={(ev) => { ev.dataTransfer.setData(ENTRY_MIME, e.id); ev.dataTransfer.setData('text/plain', e.id); ev.dataTransfer.effectAllowed = 'copy'; }}
                      onClick={() => onPick(e)}
                    >
                      {e.title}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          );
        })}
        {groups.length === 0 ? <p className="lf-pal-none">{t('nodePalette.nothingMatches')}</p> : null}
      </div>
    </aside>
  );
}

function rank(order: string[], c: string): number {
  const i = order.indexOf(c);
  return i < 0 ? order.length : i;
}

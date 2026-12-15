// The Classic node and control palettes. Right-click on empty diagram or panel opens the matching palette
// at the cursor; a pick lands at the click point and closes it. The pin keeps it open as a floating palette (then a
// pick lands at the last pointer position, and items can be dragged). Categories come in the Classic order.
import { useMemo, useRef, useState } from 'react';
import type { Surface } from '../../shared/classic';
import { CategoryGlyph, Glyph } from '../glyphs/classic';
import { CONTROL_ENTRIES, controlEntryId, isDiagramBuiltinEntry } from '../palette/catalog';
import { ENTRY_MIME } from '../palette/dnd';
import { searchCatalog } from '../palette/search';
import { allEntries } from '../shell/pick';
import { useCatalog } from '../store/catalog';
import { applyOps, useMirror } from '../store/mirror';
import { diagramSelect } from '../diagram/context';
import { controlPaletteGroups, nodePaletteGroups, type PaletteGroup, type PaletteItem } from './palette-order';
import { diagramPlaceOps, panelPlaceOps } from './place';
import { useClassic, type PaletteState } from './store';
import { categoryLabel, t } from '../i18n';

export interface ContextPaletteProps {
  docId: string;
  surface: Surface;
  win: string;
  state: PaletteState;
  /** The Classic window's size, to keep the palette inside it. */
  bounds: { width: number; height: number };
}

const W = 330;
const H = 420;

/** Places a palette item for `docId` at the palette's point (or the last pointer when pinned). */
export async function placeItem(docId: string, surface: Surface, item: PaletteItem, state: PaletteState): Promise<boolean> {
  const m = useMirror.getState();
  const doc = m.docs[docId];
  if (!doc) return false;
  if (m.running[docId]) {
    m.toast(t('pick.stopTheRunToEdit'), 'bad');
    return false;
  }
  let at = { frame: state.frame, x: state.x, y: state.y };
  const p = m.ui.pointer;
  if (state.pinned && surface === 'diagram' && p && p.docId === docId) at = { frame: p.frame, x: p.x, y: p.y };
  try {
    if (surface === 'panel') {
      const r = panelPlaceOps(item, doc, at);
      return await applyOps(docId, r.ops, r.label);
    }
    const catalog = useCatalog.getState().catalog;
    const r = diagramPlaceOps(item, { doc, frame: at.frame, at, ports: (k, c) => catalog.ports(k, c) });
    const ok = await applyOps(docId, r.ops, r.label);
    if (ok && r.node) diagramSelect.emit(docId, [r.node]);
    return ok;
  } catch (e) {
    m.toast(e instanceof Error ? e.message : String(e), 'bad');
    return false;
  }
}

function dragId(item: PaletteItem): string | null {
  if (item.t === 'entry') return item.entry.id;
  if (item.t === 'control') return controlEntryId(item.control);
  return null;
}

export function ContextPalette({ docId, surface, win, state, bounds }: ContextPaletteProps): JSX.Element {
  const catalogVersion = useCatalog((s) => s.version);
  const project = useMirror((s) => s.project);
  const [cat, setCat] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState(() => ({
    x: Math.max(4, Math.min(state.clientX, bounds.width - W - 4)),
    y: Math.max(4, Math.min(state.clientY, bounds.height - H - 4)),
  }));
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  const groups: PaletteGroup[] = useMemo(() => {
    if (surface === 'panel') return controlPaletteGroups(CONTROL_ENTRIES);
    const catalog = useCatalog.getState().catalog;
    // Classic lists its own structures and constants; the shared entries for them would show twice.
    return nodePaletteGroups(allEntries(docId).filter((e) => e.kind !== 'control' && !isDiagramBuiltinEntry(e.id)), (k) => catalog.get(k)?.glyph ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surface, docId, catalogVersion, project]);

  const items: PaletteItem[] = useMemo(() => {
    if (searching && query.trim()) {
      const all = groups.flatMap((g) => g.items);
      const hits = searchCatalog(query, all.map((i) => ({ id: i.id, title: i.title, aliases: i.t === 'entry' ? i.entry.aliases : i.t === 'control' ? i.control.aliases : [], category: '', kind: 'node' as const })));
      return hits.map((h) => all.find((i) => i.id === h.id)!).slice(0, 30);
    }
    return groups.find((g) => g.name === cat)?.items ?? [];
  }, [groups, cat, searching, query]);

  const c = useClassic.getState();
  const close = () => c.closePalette(win);
  const pick = async (item: PaletteItem) => {
    const cur = useClassic.getState().palettes[win] ?? state;
    const ok = await placeItem(docId, surface, item, cur);
    if (!ok) return;
    if (!cur.pinned) close();
    // A pinned palette places the next pick a row lower, so picks do not stack.
    else useClassic.getState().openPalette(win, { ...cur, y: cur.y + (surface === 'panel' ? 64 : 80) });
  };

  const title = surface === 'panel' ? t('controlPalette.controls') : t('nodePalette.nodes');
  const showGrid = !searching && !cat;
  return (
    <div
      className={`lf-cpal ${state.pinned ? 'pinned' : ''}`} role="dialog" aria-label={t('contextPalette.palette', { title })} data-testid="classic-palette"
      style={{ left: pos.x, top: pos.y, width: W, maxHeight: H }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <header
        className="lf-cpal-head"
        onPointerDown={(e) => {
          if (!state.pinned || (e.target as HTMLElement).closest('button')) return;
          drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => drag.current && setPos({ x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy })}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <button type="button" className="lf-cpal-icon" onClick={() => c.togglePin(win)} aria-pressed={state.pinned}
          title={state.pinned ? t('contextPalette.unpinCloseAfterEachPick') : t('contextPalette.pinKeepOpen')} aria-label={state.pinned ? t('contextPalette.unpinPalette') : t('contextPalette.pinPalette')}>
          <Glyph name={state.pinned ? 'pinned' : 'pin'} />
        </button>
        <strong>{title}</strong>
        <span className="lf-cw-grow" />
        <button type="button" className={`lf-cpal-icon ${searching ? 'on' : ''}`} onClick={() => setSearching((s) => !s)} title={t('common.search')} aria-label={t('contextPalette.searchPalette')}>
          <Glyph name="search" />
        </button>
        {state.pinned ? (
          <button type="button" className="lf-cpal-icon" onClick={close} title={t('common.close')} aria-label={t('contextPalette.closePalette')}><Glyph name="close" /></button>
        ) : null}
      </header>
      {searching ? (
        <input className="lf-cpal-search" autoFocus placeholder={t('contextPalette.search', { name: title.toLowerCase() })} value={query}
          onChange={(e) => setQuery(e.target.value)} aria-label={t('contextPalette.search', { name: title.toLowerCase() })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && items[0]) void pick(items[0]);
            if (e.key === 'Escape') close();
          }} />
      ) : (
        <nav className="lf-cpal-crumb">
          {cat ? (
            <button type="button" className="lf-cpal-back" onClick={() => setCat(null)} aria-label={t('contextPalette.backToAllCategories')}><Glyph name="back" size={12} /></button>
          ) : null}
          <span>{cat ? `${title} › ${categoryLabel(cat)}` : t('contextPalette.all', { name: title.toLowerCase() })}</span>
        </nav>
      )}
      <div className="lf-cpal-body">
        {showGrid ? (
          <ul className="lf-cpal-grid">
            {groups.map((g) => (
              <li key={g.name}>
                <button type="button" className="lf-cpal-tile cat" onClick={() => setCat(g.name)} title={categoryLabel(g.name)}>
                  <span className="lf-cpal-art"><CategoryGlyph name={g.name} /></span>
                  <span className="lf-cpal-cap">{categoryLabel(g.name)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="lf-cpal-grid">
            {items.map((i) => {
              const id = dragId(i);
              return (
                <li key={i.id}>
                  <button
                    type="button" className="lf-cpal-tile" title={i.title} onClick={() => void pick(i)} data-item={i.id}
                    draggable={!!id}
                    onDragStart={(ev) => {
                      if (!id) return;
                      ev.dataTransfer.setData(ENTRY_MIME, id);
                      ev.dataTransfer.effectAllowed = 'copy';
                    }}
                  >
                    <span className={`lf-cpal-art node ${i.t}`}>{i.glyph || i.title.charAt(0)}</span>
                    <span className="lf-cpal-cap">{i.title}</span>
                  </button>
                </li>
              );
            })}
            {items.length === 0 ? <li className="lf-cpal-none">{t('contextPalette.nothingHere')}</li> : null}
          </ul>
        )}
      </div>
    </div>
  );
}

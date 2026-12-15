import { useEffect, useMemo, useRef, useState } from 'react';
import './palette.css';
import { searchCatalog, type CatalogEntry } from './search';
import { categoryLabel, t } from '../i18n';

export interface QuickAddProps {
  /** Every node, control and subprogram that can be inserted. */
  entries: CatalogEntry[];
  /** Enter or a click. The shell inserts the entry (a node at the last pointer position, a control on the panel). */
  onPick(entry: CatalogEntry): void;
  onClose(): void;
  /** Shown under the input when a port is selected, e.g. "Will connect to Add: x". */
  hint?: string;
  initialQuery?: string;
}

const KIND_LABEL: Record<CatalogEntry['kind'], string> = { node: t('quickAdd.node'), control: t('quickAdd.control'), sub: t('toFlow.subprogram') };

export function QuickAdd({ entries, onPick, onClose, hint, initialQuery = '' }: QuickAddProps): JSX.Element {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const results = useMemo(() => searchCatalog(query, entries), [query, entries]);

  // Focus comes back where it was (the diagram canvas) when Quick Add closes, so the keyboard carries on.
  useEffect(() => {
    const doc = input.current?.ownerDocument ?? document;
    const before = doc.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      const now = doc.activeElement;
      if (before && before !== doc.body && before.isConnected && (!now || now === doc.body)) before.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (e: CatalogEntry | undefined) => {
    if (e) onPick(e);
  };

  return (
    <div className="lf-qa-backdrop" onPointerDown={onClose} data-testid="quick-add">
      <div className="lf-qa" role="dialog" aria-label={t('quickAdd.quickAdd')} onPointerDown={(e) => e.stopPropagation()}>
        <input
          ref={input} className="lf-qa-input" placeholder={t('quickAdd.addANodeControlOr')} value={query}
          role="combobox" aria-expanded aria-controls="lf-qa-list" aria-activedescendant={results[active] ? `lf-qa-${active}` : undefined}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(results.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); pick(results[active]); }
            else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
          }}
        />
        {hint ? <div className="lf-qa-hint">{hint}</div> : null}
        <ul ref={list} id="lf-qa-list" className="lf-qa-list" role="listbox">
          {results.map((r, i) => (
            <li
              key={`${r.kind}:${r.id}`} id={`lf-qa-${i}`} role="option" aria-selected={i === active} data-active={i === active}
              onMouseMove={() => setActive(i)} onClick={() => pick(r)}
            >
              <span className="lf-qa-title">{r.title}</span>
              <span className="lf-qa-cat">{categoryLabel(r.category)}</span>
              <span className="lf-qa-kind" data-kind={r.kind}>{KIND_LABEL[r.kind]}</span>
            </li>
          ))}
          {results.length === 0 ? <li className="lf-qa-none">{t('common.nothingMatches', { query })}</li> : null}
        </ul>
      </div>
    </div>
  );
}

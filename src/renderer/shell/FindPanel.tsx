// Find (Cmd+F): a floating search over every open program. Enter or a click jumps and selects.
// ShellWindows mounts it; `edit.find` opens it; onJump uses `jumpTo` in find-jump.ts.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProgramDoc } from '../../shared/model/types';
import { findInDocs, type FindResult } from './find';
import './find-panel.css';
import { t } from '../i18n';

export interface FindPanelProps {
  docs: Record<string, ProgramDoc>;
  titleOf?: (kind: string) => string | undefined;
  onJump(r: FindResult): void;
  onClose(): void;
  initialQuery?: string;
}

const FIELD_LABEL: Record<FindResult['field'], string> = { label: t('common.label'), kind: t('findPanel.kind'), constant: t('inspector.constant'), note: t('find.note'), panel: t('common.panel'), subprogram: t('toFlow.subprogram') };

export function FindPanel({ docs, titleOf, onJump, onClose, initialQuery = '' }: FindPanelProps): JSX.Element {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const results = useMemo(() => findInDocs(docs, query, { titleOf }), [docs, query, titleOf]);
  const multiDoc = Object.keys(docs).length > 1;

  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  useEffect(() => setActive(0), [query]);
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: 'nearest' }); }, [active]);

  return (
    <div className="lf-find" role="dialog" aria-label={t('common.find')} data-testid="find-panel">
      <div className="lf-find-bar">
        <input
          ref={input} value={query} placeholder={t('findPanel.findLabelsKindsConstantsAnd')} aria-label={t('common.find')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(results.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); if (results[active]) onJump(results[active]); }
            else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
          }}
        />
        <span className="lf-find-count" aria-live="polite">{query.trim() ? t('findPanel.found', { count: results.length, more: results.length >= 200 ? '+' : '' }) : ''}</span>
        <button className="lf-find-close" aria-label={t('findPanel.closeFind')} onClick={onClose}>✕</button>
      </div>
      {query.trim() ? (
        <ul ref={list} className="lf-find-list" role="listbox">
          {results.map((r, i) => (
            <li key={`${r.docId}|${r.target}|${r.frame}|${r.id}`} role="option" aria-selected={i === active} data-active={i === active}
              onMouseMove={() => setActive(i)} onClick={() => onJump(r)}>
              <span className="lf-find-field" data-field={r.field}>{FIELD_LABEL[r.field]}</span>
              <span className="lf-find-text">{r.text}</span>
              <span className="lf-find-detail">{r.detail}{multiDoc ? `, ${r.docName}` : ''}</span>
            </li>
          ))}
          {!results.length ? <li className="lf-find-none">{t('common.nothingMatches', { query: query.trim() })}</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { allTags, filterExamples, type ExampleEntry } from '../../shared/help/examples';
import './help.css';
import { t as tr } from '../i18n';

export interface ExamplesBrowserProps {
  examples: ExampleEntry[];
  /** Copies the example to the user's Examples folder and opens it (main does both). */
  onOpen(entry: ExampleEntry): void;
  onClose(): void;
  /** Where the copy goes, shown in the footer. */
  destination?: string;
  initialTags?: string[];
}

export function ExamplesBrowser({ examples, onOpen, onClose, destination = '~/Documents/LabFlow/Examples', initialTags = [] }: ExamplesBrowserProps): JSX.Element {
  const [query, setQuery] = useState('');
  const [tags, setTags] = useState<string[]>(initialTags);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const tagList = useMemo(() => allTags(examples), [examples]);
  const shown = useMemo(() => filterExamples(examples, query, tags), [examples, query, tags]);
  const toggle = (t: string) => setTags((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t]));

  return (
    <div className="lf-help-backdrop" onPointerDown={onClose} data-testid="examples-browser">
      <div className="lf-ex" role="dialog" aria-label={tr('examplesBrowser.examples')} onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}>
        <div className="lf-help-head">
          <span className="lf-help-title">{tr('examplesBrowser.examples')}</span>
          <span className="lf-ex-count">{tr('examplesBrowser.of', { count: shown.length, count2: examples.length })}</span>
          <button className="lf-help-x" onClick={onClose} aria-label={tr('examplesBrowser.closeExamples')}>{tr('common.close')}</button>
        </div>
        <input ref={input} className="lf-help-search lf-ex-search" placeholder={tr('examplesBrowser.searchExamples')} value={query} aria-label={tr('examplesBrowser.searchExamples')} onChange={(e) => setQuery(e.target.value)} />
        <div className="lf-ex-tags" role="group" aria-label={tr('examplesBrowser.filterByTag')}>
          {tagList.map((t) => (
            <button key={t} className="lf-ex-tag" aria-pressed={tags.includes(t)} onClick={() => toggle(t)}>{t}</button>
          ))}
          {tags.length ? <button className="lf-ex-clear" onClick={() => setTags([])}>{tr('common.clear')}</button> : null}
        </div>
        <div className="lf-ex-grid">
          {shown.length ? shown.map((e) => (
            <article key={e.path} className="lf-ex-card" data-testid="example-card">
              <h3>{e.title}</h3>
              <p>{e.description}</p>
              <div className="lf-ex-foot">
                <span className="lf-ex-chips">{e.tags.map((t) => <span key={t} className="lf-ex-chip">{t}</span>)}</span>
                <button className="lf-ex-open" onClick={() => onOpen(e)} aria-label={tr('examplesBrowser.open2', { title: e.title })}>{tr('examplesBrowser.open')}</button>
              </div>
            </article>
          )) : <div className="lf-help-none">{tr('examplesBrowser.noExamplesMatch')}</div>}
        </div>
        <div className="lf-ex-note">{tr('examplesBrowser.openingAnExampleCopiesIt', { destination })}</div>
      </div>
    </div>
  );
}

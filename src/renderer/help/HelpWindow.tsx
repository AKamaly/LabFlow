import { useEffect, useMemo, useRef, useState } from 'react';
import { buildHelpIndex, searchHelp, type Guide, type RefNode } from '../../shared/help/content';
import { Markdown } from './Markdown';
import './help.css';
import { categoryLabel, t as tr } from '../i18n';

export interface HelpWindowProps {
  guides: Guide[];
  /** The generated node reference, parsed. */
  nodes: RefNode[];
  initialQuery?: string;
  /** A guide id or a node kind to open first. */
  initialSelection?: string | null;
  onClose(): void;
}

type Selection = { type: 'guide'; id: string } | { type: 'node'; id: string };

export function HelpWindow({ guides, nodes, initialQuery = '', initialSelection = null, onClose }: HelpWindowProps): JSX.Element {
  const [query, setQuery] = useState(initialQuery);
  const [openCats, setOpenCats] = useState<Set<string>>(new Set());
  const index = useMemo(() => buildHelpIndex(guides, nodes), [guides, nodes]);
  const first = (): Selection | null => {
    const byNode = initialSelection ? nodes.find((n) => n.kind === initialSelection) : undefined;
    if (byNode) return { type: 'node', id: byNode.kind };
    const byGuide = guides.find((g) => g.id === initialSelection) ?? guides[0];
    return byGuide ? { type: 'guide', id: byGuide.id } : null;
  };
  const [sel, setSel] = useState<Selection | null>(first);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const hits = useMemo(() => searchHelp(index, query), [index, query]);
  const categories = useMemo(() => {
    const m = new Map<string, RefNode[]>();
    for (const n of nodes) (m.get(n.category) ?? m.set(n.category, []).get(n.category)!).push(n);
    return [...m.entries()];
  }, [nodes]);

  const guide = sel?.type === 'guide' ? guides.find((g) => g.id === sel.id) : undefined;
  const node = sel?.type === 'node' ? nodes.find((n) => n.kind === sel.id) : undefined;
  const isSel = (t: Selection['type'], id: string) => sel?.type === t && sel.id === id;

  return (
    <div className="lf-help-backdrop" onPointerDown={onClose} data-testid="help-window">
      <div className="lf-help" role="dialog" aria-label={tr('helpWindow.labflowHelp')} onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } }}>
        <aside className="lf-help-side">
          <div className="lf-help-head">
            <span className="lf-help-title">{tr('helpWindow.labflowHelp')}</span>
            <button className="lf-help-x" onClick={onClose} aria-label={tr('helpWindow.closeHelp')}>{tr('common.close')}</button>
          </div>
          <input ref={input} className="lf-help-search" placeholder={tr('helpWindow.searchGuidesAndNodes')} value={query} aria-label={tr('helpWindow.searchHelp')}
            onChange={(e) => setQuery(e.target.value)} />
          <div className="lf-help-scroll">
            {query.trim() ? (
              hits.length ? (
                <ul className="lf-help-list" aria-label={tr('helpWindow.searchResults')}>
                  {hits.map((h) => (
                    <li key={`${h.type}:${h.id}`}>
                      <button className="lf-help-item" data-active={isSel(h.type, h.id)} onClick={() => setSel({ type: h.type, id: h.id })}>
                        <span className="lf-help-item-title">{h.title}</span>
                        <span className="lf-help-tag" data-kind={h.type}>{h.type === 'guide' ? tr('helpWindow.guide') : categoryLabel(h.category)}</span>
                        <span className="lf-help-snippet">{h.snippet}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <div className="lf-help-none">{tr('common.nothingMatches', { query: query.trim() })}</div>
            ) : (
              <>
                <div className="lf-help-group">{tr('helpWindow.guides')}</div>
                <ul className="lf-help-list">
                  {guides.map((g) => (
                    <li key={g.id}><button className="lf-help-item" data-active={isSel('guide', g.id)} onClick={() => setSel({ type: 'guide', id: g.id })}>
                      <span className="lf-help-item-title">{g.title}</span></button></li>
                  ))}
                </ul>
                <div className="lf-help-group">{tr('helpWindow.nodeReference')}</div>
                {categories.map(([cat, list]) => {
                  const open = openCats.has(cat);
                  return (
                    <div key={cat}>
                      <button className="lf-help-cat" aria-expanded={open}
                        onClick={() => setOpenCats((s) => { const n = new Set(s); if (n.has(cat)) n.delete(cat); else n.add(cat); return n; })}>
                        <span className="lf-help-chev" data-open={open} />{categoryLabel(cat)}<span className="lf-help-count">{list.length}</span>
                      </button>
                      {open ? (
                        <ul className="lf-help-list lf-help-nested">
                          {list.map((n) => (
                            <li key={n.kind}><button className="lf-help-item" data-active={isSel('node', n.kind)} onClick={() => setSel({ type: 'node', id: n.kind })}>
                              <span className="lf-help-item-title">{n.title}</span></button></li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </aside>
        <main className="lf-help-main" aria-live="polite">
          {guide ? <Markdown text={guide.body} /> : null}
          {node ? <NodeArticle node={node} /> : null}
          {!guide && !node ? <div className="lf-help-none">{tr('helpWindow.pickAGuideOrA')}</div> : null}
        </main>
      </div>
    </div>
  );
}

export function NodeArticle({ node }: { node: RefNode }): JSX.Element {
  return (
    <article className="lf-help-md" data-testid="help-node">
      <h1>{node.title}</h1>
      <p className="lf-help-meta"><code>{node.kind}</code>{' '}{tr('helpWindow.in', { category: categoryLabel(node.category) })}</p>
      {node.aliases.length ? <p className="lf-help-meta">{tr('helpWindow.alsoFoundAs', { names: node.aliases.join(', ') })}</p> : null}
      <p>{node.doc}</p>
      {([[tr('common.inputs'), node.inputs], [tr('common.outputs'), node.outputs]] as const).map(([name, list]) => list.length ? (
        <div key={name}>
          <h3>{name}</h3>
          <ul>{list.map((p) => <li key={p.label}><strong>{p.label}</strong>: {p.type}</li>)}</ul>
        </div>
      ) : null)}
    </article>
  );
}

import type { ReactNode } from 'react';
import { parseMarkdown, type Inline } from '../../shared/help/markdown';

function inline(parts: Inline[]): ReactNode[] {
  return parts.map((p, i) => (p.t === 'code' ? <code key={i}>{p.text}</code> : p.t === 'bold' ? <strong key={i}>{p.text}</strong> : <span key={i}>{p.text}</span>));
}

/** Renders our own guide markdown. Text is always escaped by React, so no raw HTML ever reaches the page. */
export function Markdown({ text }: { text: string }): JSX.Element {
  const blocks = parseMarkdown(text);
  return (
    <div className="lf-help-md">
      {blocks.map((b, i) => {
        if (b.t === 'heading') {
          const H = (`h${b.level}`) as 'h1' | 'h2' | 'h3';
          return <H key={i} id={b.id}>{b.text}</H>;
        }
        if (b.t === 'paragraph') return <p key={i}>{inline(b.inline)}</p>;
        if (b.t === 'code') return <pre key={i}><code>{b.text}</code></pre>;
        const L = b.ordered ? 'ol' : 'ul';
        return <L key={i}>{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</L>;
      })}
    </div>
  );
}

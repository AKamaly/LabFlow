import { useEffect, useState } from 'react';
import { str, type ControlProps } from './types';

export function TextControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  const ro = !interactive || item.role === 'indicator';
  const commit = () => {
    if (draft !== null && draft !== str(value)) onChange(draft);
    setDraft(null);
  };
  return (
    <input
      className="lf-ctl lf-input lf-text" aria-label={item.label} readOnly={ro} value={draft ?? str(value)}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

export function TextAreaControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  const ro = !interactive || item.role === 'indicator';
  return (
    <textarea
      className="lf-ctl lf-input lf-textarea" aria-label={item.label} readOnly={ro} value={draft ?? str(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== str(value)) onChange(draft);
        setDraft(null);
      }}
    />
  );
}

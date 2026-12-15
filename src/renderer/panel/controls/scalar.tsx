// Small editors for one value of a given DataType, used inside Array and Record controls.
import { useEffect, useState } from 'react';
import { defaultValue, type DataType } from '../../../shared/types/datatype';
import { parseNumber } from './format';

interface Props { type: DataType; value: unknown; editable: boolean; onChange(v: unknown): void; label?: string }

export function ScalarEditor({ type, value, editable, onChange, label }: Props): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  switch (type.k) {
    case 'bool':
      return (
        <input type="checkbox" aria-label={label} checked={value === true} disabled={!editable} onChange={(e) => onChange(e.target.checked)} />
      );
    case 'f64': case 'i32': case 'u32': case 'time': case 'enum': {
      const shown = typeof value === 'number' ? String(value) : '';
      return (
        <input
          className="lf-cell" aria-label={label} readOnly={!editable} value={draft ?? shown}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const n = draft === null ? undefined : parseNumber(draft);
            if (n !== undefined) onChange(type.k === 'f64' || type.k === 'time' ? n : Math.trunc(n));
            setDraft(null);
          }}
        />
      );
    }
    case 'string': case 'path': case 'session':
      return (
        <input
          className="lf-cell" aria-label={label} readOnly={!editable} value={draft ?? (typeof value === 'string' ? value : '')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft !== null) onChange(draft);
            setDraft(null);
          }}
        />
      );
    default:
      return <span className="lf-cell lf-cell-static">{JSON.stringify(value)}</span>;
  }
}

export function blankOf(type: DataType): unknown {
  return defaultValue(type);
}

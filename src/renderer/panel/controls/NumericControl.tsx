import { useEffect, useState } from 'react';
import { numericKindOf } from '../../../shared/types/numeric';
import { formatNumeric, readNumeric, stepNumeric } from '../representation';
import { num, prop, type ControlProps } from './types';

export function NumericControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const fmt = prop<string>(item, 'format', '%.3f');
  const unit = prop<string>(item, 'unit', '');
  // The representation (i8 to u64, single, double, extended, complex) decides how text is read and shown.
  const kind = numericKindOf(item.type);
  const shown = formatNumeric(fmt, value);
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  const commit = () => {
    if (draft === null) return;
    const v = readNumeric(kind, draft, item.props['min'], item.props['max']);
    if (v !== undefined) onChange(v);
    setDraft(null);
  };
  return (
    <div className="lf-ctl lf-numeric" data-role={item.role} data-repr={kind ?? undefined}>
      <input
        className="lf-input" aria-label={item.label} readOnly={!interactive || item.role === 'indicator'}
        value={draft ?? shown} inputMode="decimal"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setDraft(null);
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const step = num(item.props['step'], 1) * (e.key === 'ArrowUp' ? 1 : -1);
            if (interactive && item.role === 'control') onChange(stepNumeric(kind, value, step, item.props['min'], item.props['max']));
          }
        }}
      />
      {unit ? <span className="lf-unit">{unit}</span> : null}
    </div>
  );
}

import { ScalarEditor } from './scalar';
import type { ControlProps } from './types';

export function RecordControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const fields = item.type.k === 'record' ? item.type.fields : [];
  const rec = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const editable = interactive && item.role === 'control';
  return (
    <div className="lf-ctl lf-record" aria-label={item.label}>
      {fields.map((f) => (
        <label key={f.name} className="lf-record-row">
          <span className="lf-record-name">{f.name}</span>
          <ScalarEditor type={f.type} value={rec[f.name]} editable={editable} label={f.name}
            onChange={(nv) => onChange({ ...rec, [f.name]: nv })} />
        </label>
      ))}
    </div>
  );
}

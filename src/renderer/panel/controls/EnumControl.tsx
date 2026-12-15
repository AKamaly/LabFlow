import { num, prop, type ControlProps } from './types';

export function EnumControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const items = prop<string[]>(item, 'items', item.type.k === 'enum' ? item.type.items : []);
  return (
    <select
      className="lf-ctl lf-select" data-style={prop(item, 'style', 'ring')} aria-label={item.label} value={num(value)}
      disabled={!interactive || item.role === 'indicator'} onChange={(e) => onChange(Number(e.target.value))}
    >
      {items.map((t, i) => <option key={i} value={i}>{t}</option>)}
    </select>
  );
}

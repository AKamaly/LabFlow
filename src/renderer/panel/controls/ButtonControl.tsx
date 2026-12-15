import { prop, type ControlProps } from './types';

/** A `latch` button sends true once; the engine resets it after the program reads it. A `switch` button toggles. */
export function ButtonControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const latch = prop(item, 'mechanical', 'latch') === 'latch';
  const on = value === true;
  return (
    <button
      type="button" className="lf-ctl lf-button" data-on={on} disabled={!interactive}
      aria-pressed={latch ? undefined : on}
      onClick={() => onChange(latch ? true : !on)}
    >
      {item.label}
    </button>
  );
}

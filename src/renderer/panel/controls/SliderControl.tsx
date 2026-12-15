import { num, prop, type ControlProps } from './types';

/**
 * A slider. props.orientation 'vertical' stands it up; props.style 'fill' draws a bar filled to the value (a progress
 * bar, or a tank when vertical), which a control still drags.
 */
export function SliderControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const min = prop<number>(item, 'min', 0), max = prop<number>(item, 'max', 100);
  const vertical = prop<string>(item, 'orientation', 'horizontal') === 'vertical';
  const fill = prop<string>(item, 'style', 'slider') === 'fill';
  const v = num(value);
  const live = interactive && item.role === 'control';
  const pct = max === min ? 0 : Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  const range = (
    <input
      type="range" aria-label={item.label} min={min} max={max} step={prop(item, 'step', (max - min) / 100)}
      value={v} disabled={!live} className={fill ? 'lf-fill-input' : undefined}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
  const shown = <span className="lf-slider-value">{String(Math.round(v * 100) / 100)}</span>;
  if (fill) {
    return (
      <div className="lf-ctl lf-slider lf-fill" data-orient={vertical ? 'vertical' : 'horizontal'}>
        <div className="lf-fill-track" role={live ? undefined : 'meter'} aria-label={live ? undefined : item.label}
          aria-valuemin={min} aria-valuemax={max} aria-valuenow={v}>
          <div className="lf-fill-bar" style={vertical ? { height: `${pct}%` } : { width: `${pct}%` }} />
          {live ? range : null}
        </div>
        {shown}
      </div>
    );
  }
  return (
    <div className="lf-ctl lf-slider" data-orient={vertical ? 'vertical' : 'horizontal'}>
      {range}
      {shown}
    </div>
  );
}

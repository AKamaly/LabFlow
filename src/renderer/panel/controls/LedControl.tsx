import { prop, type ControlProps } from './types';

export function LedControl({ item, value }: ControlProps): JSX.Element {
  const on = value === true;
  return (
    <span
      className="lf-ctl lf-led" role="img" aria-label={`${item.label} ${on ? 'on' : 'off'}`}
      data-on={on} data-token={prop(item, 'onToken', 'ok')}
    />
  );
}

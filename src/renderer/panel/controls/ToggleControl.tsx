import type { ControlProps } from './types';
import { t } from '../../i18n';

export function ToggleControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const on = value === true;
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={item.label}
      className="lf-ctl lf-toggle" data-on={on} disabled={!interactive || item.role === 'indicator'}
      onClick={() => onChange(!on)}
    >
      <span className="lf-toggle-knob" />
      <span className="lf-toggle-text">{on ? t('common.on') : t('common.off')}</span>
    </button>
  );
}

import type { ControlProps } from './types';
import { t } from '../../i18n';

export function ErrorBoxControl({ item, value }: ControlProps): JSX.Element {
  const e = (typeof value === 'object' && value !== null ? value : {}) as { status?: boolean; code?: number; source?: string };
  const bad = e.status === true;
  return (
    <div className="lf-ctl lf-errorbox" data-bad={bad} role="status" aria-label={item.label}>
      <span className="lf-errorbox-state">{bad ? t('ops.error') : t('highlight.noError')}</span>
      <span className="lf-errorbox-code">{bad ? t('errorBoxControl.code', { value: e.code ?? 0 }) : t('errorBoxControl.code0')}</span>
      {bad && e.source ? <span className="lf-errorbox-source">{e.source}</span> : null}
    </div>
  );
}

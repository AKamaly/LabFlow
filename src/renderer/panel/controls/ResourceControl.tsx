import { str, type ControlProps } from './types';
import { t } from '../../i18n';

export function ResourceControl({ item, value, interactive, onChange, resources = [] }: ControlProps): JSX.Element {
  const cur = str(value);
  const options = cur && !resources.includes(cur) ? [cur, ...resources] : resources;
  return (
    <select
      className="lf-ctl lf-select" aria-label={item.label} value={cur}
      disabled={!interactive || item.role === 'indicator'} onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{t('resourceControl.chooseAnInstrument')}</option>
      {options.map((r) => <option key={r} value={r}>{r}</option>)}
    </select>
  );
}

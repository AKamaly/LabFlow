import { prop, str, type ControlProps } from './types';
import { t } from '../../i18n';

export function PathControl({ item, value, interactive, onChange, onBrowse }: ControlProps): JSX.Element {
  const mode = prop<'open' | 'save' | 'folder'>(item, 'mode', 'open');
  const ro = !interactive || item.role === 'indicator';
  return (
    <div className="lf-ctl lf-path">
      <input className="lf-input" aria-label={item.label} readOnly={ro} value={str(value)} onChange={(e) => onChange(e.target.value)} />
      {!ro && onBrowse ? (
        <button type="button" className="lf-mini" onClick={() => void onBrowse(mode).then((p) => p !== undefined && onChange(p))}>
          {t('pathControl.browse')}
        </button>
      ) : null}
    </div>
  );
}

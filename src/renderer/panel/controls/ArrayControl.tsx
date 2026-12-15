import { blankOf, ScalarEditor } from './scalar';
import type { ControlProps } from './types';
import { t } from '../../i18n';

export function ArrayControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const list = Array.isArray(value) ? value : [];
  const of = item.type.k === 'array' ? item.type.of : { k: 'f64' as const };
  const editable = interactive && item.role === 'control';
  return (
    <div className="lf-ctl lf-array" aria-label={item.label}>
      <div className="lf-array-rows">
        {list.map((v, i) => (
          <div key={i} className="lf-array-row">
            <span className="lf-index">{i}</span>
            <ScalarEditor type={of} value={v} editable={editable} label={`${item.label} ${i}`}
              onChange={(nv) => onChange(list.map((x, j) => (j === i ? nv : x)))} />
          </div>
        ))}
        {list.length === 0 ? <div className="lf-empty">{t('arrayControl.empty')}</div> : null}
      </div>
      {editable ? (
        <div className="lf-array-tools">
          <button type="button" className="lf-mini" onClick={() => onChange([...list, blankOf(of)])}>{t('common.add2')}</button>
          <button type="button" className="lf-mini" disabled={!list.length} onClick={() => onChange(list.slice(0, -1))}>{t('common.remove')}</button>
        </div>
      ) : null}
    </div>
  );
}

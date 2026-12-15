import type { ControlProps } from './types';
import { t } from '../../i18n';

/** I16: a kind with no renderer (an op from a pack can add one) shows a placeholder, not a blank window. */
export function UnknownControl({ item }: ControlProps): JSX.Element {
  return <span className="lf-ctl lf-label-deco" data-testid="unknown-control">{t('panelEditor.cannotShowItem', { kind: String(item.kind) })}</span>;
}

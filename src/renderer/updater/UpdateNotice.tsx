// The update notice, a small card in the window's bottom corner. "LabFlow X is available" with
// Download and Later, then the download's progress, then Restart to Update. It never covers the canvas's middle and
// never takes focus; nothing is downloaded or installed until the user clicks.
import { useEffect, useState } from 'react';
import type { UpdateApi, UpdateState } from '../../shared/update';
import { t } from '../i18n';
import './update.css';

export function UpdateNotice({ api = window.lf.update }: { api?: UpdateApi | undefined }): JSX.Element | null {
  const [state, setState] = useState<UpdateState>({ s: 'idle' });
  useEffect(() => {
    if (!api) return undefined;
    let live = true;
    const off = api.onState((s) => setState(s));
    void api.getState().then((s) => {
      if (live) setState(s);
    }, () => undefined);
    return () => {
      live = false;
      off();
    };
  }, [api]);
  if (!api) return null;
  const later = <button type="button" onClick={() => void api.dismiss()}>{t('update.later')}</button>;
  let body: JSX.Element;
  switch (state.s) {
    case 'available':
      body = (
        <>
          <div className="lf-upd-text">{t('update.available', { version: state.version })}</div>
          <div className="lf-upd-actions">
            {later}
            <button type="button" className="primary" onClick={() => void api.download()}>
              {state.method === 'page' ? t('update.openPage') : t('update.download')}
            </button>
          </div>
        </>
      );
      break;
    case 'downloading':
      body = (
        <>
          <div className="lf-upd-text">{t('update.downloading', { version: state.version, percent: state.percent })}</div>
          <div className="lf-upd-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.percent}>
            <span style={{ width: `${state.percent}%` }} />
          </div>
        </>
      );
      break;
    case 'ready':
      body = (
        <>
          <div className="lf-upd-text">{t('update.ready', { version: state.version })}</div>
          <div className="lf-upd-actions">
            {later}
            <button type="button" className="primary" onClick={() => void api.install()}>{t('update.restart')}</button>
          </div>
        </>
      );
      break;
    case 'failed':
      body = (
        <>
          <div className="lf-upd-text bad">{t('update.failed', { version: state.version, error: state.error })}</div>
          <div className="lf-upd-actions">
            {later}
            <button type="button" onClick={() => void api.download()}>{t('update.retry')}</button>
          </div>
        </>
      );
      break;
    default:
      return null;
  }
  return (
    <div className="lf-upd" role="status" aria-live="polite" aria-label={t('update.noticeLabel')} data-testid="update-notice" data-state={state.s}>
      {body}
    </div>
  );
}

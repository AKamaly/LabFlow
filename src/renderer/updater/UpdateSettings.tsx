// Settings > Updates. The automatic check (on by default, at most once a day) and Check Now.
import { useEffect, useState } from 'react';
import type { UpdateApi, UpdatePrefsInfo } from '../../shared/update';
import { t } from '../i18n';
import './update.css';

export function UpdateSettings({ api = window.lf.update }: { api?: UpdateApi | undefined }): JSX.Element | null {
  const [prefs, setPrefs] = useState<UpdatePrefsInfo | null>(null);
  useEffect(() => {
    void api?.getPrefs().then(setPrefs, () => undefined);
  }, [api]);
  if (!api || !prefs) return null;
  return (
    <section className="lf-set-section" aria-label={t('update.settingsTitle')} data-testid="update-settings">
      <h3>{t('update.settingsTitle')}</h3>
      <label className="lf-upd-check">
        <input type="checkbox" checked={prefs.autoCheck} disabled={!prefs.enabled} data-testid="update-autocheck"
          onChange={(e) => {
            const on = e.target.checked;
            setPrefs({ ...prefs, autoCheck: on });   // at once; main's answer confirms it
            void api.setAutoCheck(on).then(setPrefs, () => setPrefs({ ...prefs }));
          }} />
        {t('update.autoCheck')}
      </label>
      <p className="lf-set-help">{prefs.enabled ? t('update.settingsHelp') : t('update.offDetail', { version: prefs.version })}</p>
      <div className="lf-upd-row">
        <span className="lf-set-meta">{t('update.currentVersion', { version: prefs.version })}</span>
        <button type="button" onClick={() => void api.check()}>{t('update.checkNow')}</button>
      </div>
    </section>
  );
}

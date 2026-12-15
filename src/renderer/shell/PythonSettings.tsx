// Settings > Python. The path to the Python 3 that Call Python nodes use. Empty means LabFlow finds
// Python 3 itself (py or python3 on Windows, python3 on the Mac and Linux). Check shows which Python that is.
import { useEffect, useState } from 'react';
import type { LfResult, PythonCheck } from '../../shared/ipc';
import { t } from '../i18n';
import './python-settings.css';

export interface PythonSettingsApi {
  get(): Promise<LfResult<string>>;
  set(path: string): Promise<LfResult<string>>;
  check(path?: string): Promise<LfResult<PythonCheck>>;
}

export function PythonSettings({ api }: { api: PythonSettingsApi }): JSX.Element {
  const [path, setPath] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  useEffect(() => {
    void api.get().then((r) => {
      if (r.ok) { setPath(r.value); setSaved(r.value); }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = async () => {
    const r = await api.set(path);
    if (!r.ok) { setMessage({ text: r.error, bad: true }); return; }
    setSaved(r.value);
    setPath(r.value);
    setMessage({ text: r.value ? t('pythonSettings.saved', { path: r.value }) : t('pythonSettings.savedAutomatic'), bad: false });
  };
  const check = async () => {
    setBusy(true);
    setMessage(null);
    const r = await api.check(path);
    setBusy(false);
    setMessage(r.ok ? { text: t('pythonSettings.found', { version: r.value.version, path: r.value.executable }), bad: false } : { text: r.error, bad: true });
  };
  return (
    <section className="lf-set-section" aria-label={t('pythonSettings.python')} data-testid="python-settings">
      <h3>{t('pythonSettings.python')}</h3>
      <p className="lf-set-help">{t('pythonSettings.help')}</p>
      <form className="lf-set-form lf-py-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>
          <span>{t('pythonSettings.pythonPath')}</span>
          <input value={path} onChange={(e) => setPath(e.target.value)} placeholder={t('pythonSettings.findAutomatically')} spellCheck={false}
            aria-label={t('pythonSettings.pythonPath')} />
        </label>
        <button type="button" onClick={() => void check()} disabled={busy}>{busy ? t('pythonSettings.checking') : t('pythonSettings.check')}</button>
        <button type="submit" className="primary" disabled={path.trim() === saved}>{t('pythonSettings.save')}</button>
      </form>
      {message ? <div className={`lf-set-message ${message.bad ? 'bad' : ''}`} role={message.bad ? 'alert' : 'status'}>{message.text}</div> : null}
    </section>
  );
}

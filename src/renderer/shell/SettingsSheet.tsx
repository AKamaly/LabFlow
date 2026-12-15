// Shell integration 3 (I13): LabFlow Settings: the layout and the LabVIEW bridge tokens: paste a bridge's token to
// save it in the Keychain, or clear it. A saved token is never shown again; the list says only that one is saved.
// LabVIEW is a trademark of National Instruments.
import { useEffect, useState } from 'react';
import type { BridgeTokenInfo } from '../../shared/ipc';
import { LayoutSettings } from '../classic/ClassicSettings';
import { useShellUi } from './shell-ui';
import './shell3.css';
import { t } from '../i18n';
import { LanguageSettings } from '../i18n/LanguageSettings';
import { UpdateSettings } from '../updater/UpdateSettings';
import { PythonSettings } from './PythonSettings';

export interface BridgeSettingsApi {
  list(): Promise<{ ok: true; value: BridgeTokenInfo[] } | { ok: false; error: string }>;
  setToken(address: string, token: string): Promise<{ ok: true; value: BridgeTokenInfo } | { ok: false; error: string }>;
  clearToken(address: string): Promise<{ ok: true; value: void } | { ok: false; error: string }>;
}

export function BridgeSettings({ api }: { api: BridgeSettingsApi }): JSX.Element {
  const [list, setList] = useState<BridgeTokenInfo[]>([]);
  const [address, setAddress] = useState('');
  const [token, setToken] = useState('');
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const reload = async () => {
    const r = await api.list();
    if (r.ok) setList(r.value);
    else setMessage({ text: r.error, bad: true });
  };
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = async () => {
    const r = await api.setToken(address, token);
    if (!r.ok) {
      setMessage({ text: r.error, bad: true });   // Minor 12: keep the pasted token so the user can fix the address
      return;
    }
    setToken('');
    setAddress('');
    setMessage({ text: t('settingsSheet.savedTheTokenForIn', { host: r.value.host, port: r.value.port }), bad: false });
    await reload();
  };
  const clear = async (b: BridgeTokenInfo) => {
    const r = await api.clearToken(`${b.host}:${b.port}`);
    setMessage(r.ok ? { text: t('settingsSheet.clearedTheTokenFor', { host: b.host, port: b.port }), bad: false } : { text: r.error, bad: true });
    await reload();
  };
  return (
    <section className="lf-set-section" aria-label={t('settingsSheet.labviewBridge')}>
      <h3>{t('settingsSheet.labviewBridge')}</h3>
      <p className="lf-set-help">
        {t('settingsSheet.labviewBridgeCallNodesAnd')}
      </p>
      <ul className="lf-set-list" data-testid="bridge-tokens">
        {list.map((b) => (
          <li key={`${b.host}:${b.port}`}>
            <span className="lf-set-name">{b.host}:{b.port}</span>
            <span className="lf-set-meta">{b.hint}</span>
            <span className="lf-grow" />
            <button onClick={() => void clear(b)} aria-label={t('settingsSheet.clearTheTokenFor', { host: b.host, port: b.port })}>{t('common.clear')}</button>
          </li>
        ))}
        {!list.length ? <li className="lf-set-empty">{t('settingsSheet.noBridgeTokensSaved')}</li> : null}
      </ul>
      <form className="lf-set-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>
          <span>{t('settingsSheet.bridgeAddress')}</span>
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="lab-pc:3363" spellCheck={false} aria-label={t('settingsSheet.bridgeAddress')} />
        </label>
        <label>
          <span>{t('settingsSheet.token')}</span>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" aria-label={t('settingsSheet.bridgeToken')} />
        </label>
        <button type="submit" className="primary" disabled={!address.trim() || !token.trim()}>{t('settingsSheet.saveToken')}</button>
      </form>
      {message ? <div className={`lf-set-message ${message.bad ? 'bad' : ''}`} role={message.bad ? 'alert' : 'status'}>{message.text}</div> : null}
    </section>
  );
}

export function SettingsSheet(): JSX.Element {
  const close = () => useShellUi.getState().set({ settings: false });
  return (
    <div className="lf-sheet-backdrop">
      <div className="lf-sheet lf-settings" role="dialog" aria-label={t('common.settings')} data-testid="settings-sheet">
        <div className="lf-sheet-head"><span className="lf-sheet-title">{t('common.settings')}</span><span className="lf-grow" /><button onClick={close}>{t('common.close')}</button></div>
        <div className="lf-set-body">
          <LayoutSettings />{/* Layout, LabFlow or Classic. */}
          <LanguageSettings />{/* System, English or Arabic. */}
          <BridgeSettings api={window.lf.bridge} />
          <UpdateSettings />{/* Automatic update check */}
          <PythonSettings api={window.lf.python} />{/* Call Python. */}
        </div>
      </div>
    </div>
  );
}

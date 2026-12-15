// Tools > Packs...: lists installed packs with their permissions, installs from a folder after the trust card,
// turns packs on and off, and uninstalls (removes the folder). Self-contained: the shell passes `api`
// (backed by main's src/main/packs over IPC) and decides where the window lives.
import { useCallback, useEffect, useState } from 'react';
import { INSTALL_WARNING, PERMISSION_TEXT, type InstalledPack, type PackInspection, type PackManagerApi } from '../../shared/packs';
import './packs.css';
import { t } from '../i18n';

export interface PackManagerProps {
  api: PackManagerApi;
  /** A project is open, so packs can be installed into it. */
  hasProject: boolean;
  onClose?: () => void;
  /** Called after any change, with the new list (for example to refresh the palettes from the catalog). */
  onChanged?: (packs: InstalledPack[]) => void;
}

const SCOPE_TEXT: Record<InstalledPack['scope'], string> = { core: t('contextHelp.builtIn'), bundled: t('packManager.comesWithLabflow'), user: t('packManager.yourPacks'), project: t('packManager.thisProject') };

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusText(p: InstalledPack): { text: string; tone: 'ok' | 'muted' | 'warn' | 'bad' } {
  if (p.error) return { text: p.error, tone: 'bad' };
  if (p.scope === 'core') return { text: t('packManager.alwaysOn'), tone: 'ok' };
  if (!p.trusted) return { text: t('packManager.cameWithTheProjectTurn'), tone: 'warn' };
  if (!p.enabled) return { text: t('common.off'), tone: 'muted' };
  if (p.shadowedBy) return { text: t('packManager.theProjectHasItsOwn'), tone: 'muted' };
  return { text: p.kinds.length ? t('packManager.onNode', { count: p.kinds.length }) : t('common.on'), tone: 'ok' };
}

function Permissions({ list }: { list: string[] }): JSX.Element {
  if (!list.length) return <span className="lf-packs-perm-none">{t('packManager.noSpecialPermissions')}</span>;
  return (
    <span className="lf-packs-perms">
      {list.map((p) => <span key={p} className="lf-packs-perm" title={PERMISSION_TEXT[p as keyof typeof PERMISSION_TEXT]}>{p}</span>)}
    </span>
  );
}

export function PackManager({ api, hasProject, onClose, onChanged }: PackManagerProps): JSX.Element {
  const [packs, setPacks] = useState<InstalledPack[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<PackInspection | null>(null);
  const [scope, setScope] = useState<'user' | 'project'>('user');
  const [trustAsk, setTrustAsk] = useState<InstalledPack | null>(null);
  const [removeAsk, setRemoveAsk] = useState<InstalledPack | null>(null);

  const refresh = useCallback(async () => {
    try { setPacks(await api.list()); setError(''); } catch (e) { setError((e as Error).message); }
  }, [api]);
  useEffect(() => { void refresh(); }, [refresh]);

  const act = async (fn: () => Promise<InstalledPack[]>): Promise<boolean> => {
    setBusy(true);
    try {
      const next = await fn();
      setPacks(next);
      setError('');
      onChanged?.(next);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const pick = async (): Promise<void> => {
    setError('');
    try {
      const r = await api.pickFolder();
      if (r) { setCard(r); setScope(r.ok && r.replaces?.scope === 'project' && hasProject ? 'project' : 'user'); }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toggle = (p: InstalledPack): void => {
    if (p.scope === 'core') return;
    if (!p.enabled && !p.trusted) { setTrustAsk(p); return; }
    void act(() => api.setEnabled(p.id, p.scope as 'bundled' | 'user' | 'project', !p.enabled));
  };

  return (
    <div className="lf-packs" role="dialog" aria-label={t('packManager.packs')}>
      <div className="lf-packs-head">
        <div className="lf-packs-title">{t('packManager.packs')}</div>
        <div className="lf-packs-sub">{t('packManager.packsAddNodesAndPanel')}</div>
        <span className="lf-packs-spacer" />
        <button type="button" className="lf-packs-btn lf-packs-primary" data-testid="install-folder" disabled={busy} onClick={() => void pick()}>
          {t('packManager.installFromFolder')}
        </button>
        {onClose && <button type="button" className="lf-packs-btn" onClick={onClose}>{t('common.done')}</button>}
      </div>
      {error && <div className="lf-packs-err" role="alert">{error}</div>}
      <ul className="lf-packs-list">
        {packs.map((p) => {
          const st = statusText(p);
          const m = p.manifest;
          const key = `${p.scope}:${p.dir ?? p.id}`;
          return (
            <li key={key} className="lf-packs-row" data-enabled={p.enabled}>
              <div className="lf-packs-main">
                <div className="lf-packs-name">
                  <span>{m?.name ?? p.id}</span>
                  {m && <span className="lf-packs-ver">{m.version}</span>}
                  <span className="lf-packs-scope" data-scope={p.scope}>{SCOPE_TEXT[p.scope]}</span>
                </div>
                {m && <div className="lf-packs-desc">{m.description}</div>}
                <div className="lf-packs-meta">
                  <span>{p.id}</span>
                  {m && <span>{t('packManager.by', { author: m.author })}</span>}
                  {m && <Permissions list={m.permissions} />}
                </div>
                <div className="lf-packs-status" data-tone={st.tone}>{st.text}</div>
                {removeAsk === p && (
                  <div className="lf-packs-confirm">
                    <span>{p.dir ? t('packManager.uninstallThisDeletesItsFolderAt', { name: m?.name ?? p.id, dir: p.dir }) : t('packManager.uninstallThisDeletesItsFolder', { name: m?.name ?? p.id })}</span>
                    <button type="button" className="lf-packs-btn" onClick={() => setRemoveAsk(null)}>{t('common.cancel')}</button>
                    <button type="button" className="lf-packs-btn lf-packs-danger" disabled={busy}
                      onClick={() => void act(() => api.uninstall(p.id, p.scope as 'user' | 'project')).then(() => setRemoveAsk(null))}>{t('packManager.uninstall')}</button>
                  </div>
                )}
                {trustAsk === p && (
                  <div className="lf-packs-confirm">
                    <span>{t('packManager.turnOnForThisProject', { INSTALL_WARNING, value: m?.name ?? p.id })}</span>
                    <button type="button" className="lf-packs-btn" onClick={() => setTrustAsk(null)}>{t('common.cancel')}</button>
                    <button type="button" className="lf-packs-btn lf-packs-primary" disabled={busy}
                      onClick={() => void act(() => api.setEnabled(p.id, 'project', true)).then(() => setTrustAsk(null))}>{t('packManager.turnOn')}</button>
                  </div>
                )}
              </div>
              {p.scope !== 'core' && (
                <div className="lf-packs-actions">
                  <label className="lf-packs-switch">
                    <input type="checkbox" checked={p.enabled} disabled={busy || !m} onChange={() => toggle(p)} aria-label={t('packManager.turnOnOrOff', { value: m?.name ?? p.id })} />
                    <span>{p.enabled ? t('common.on') : t('common.off')}</span>
                  </label>
                  {p.scope !== 'bundled' && <button type="button" className="lf-packs-btn" disabled={busy} onClick={() => setRemoveAsk(p)}>{t('packManager.uninstall')}</button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {card && (
        <div className="lf-packs-scrim">
          <div className="lf-packs-card" role="alertdialog" aria-label={t('packManager.installPack')}>
            {card.ok ? (
              <>
                <div className="lf-packs-card-title">{t('packManager.install', { name: card.manifest.name, version: card.manifest.version })}</div>
                <div className="lf-packs-desc">{card.manifest.description}</div>
                <div className="lf-packs-meta"><span>{card.manifest.id}</span><span>{t('packManager.by', { author: card.manifest.author })}</span>
                  <span>{t('packManager.file', { count: card.files, size: sizeText(card.bytes) })}</span></div>
                <div className="lf-packs-card-h">{t('packManager.itAsksTo')}</div>
                {card.permissions.length ? (
                  <ul className="lf-packs-card-perms">{card.permissions.map((p) => <li key={p.id}><b>{p.id}</b>: {p.text}</li>)}</ul>
                ) : <div className="lf-packs-perm-none">{t('packManager.noSpecialPermissions')}</div>}
                <div className="lf-packs-warn">{INSTALL_WARNING}</div>
                {card.replaces && <div className="lf-packs-status" data-tone="warn">{t('packManager.thisReplacesTheInstalledCopy', { version: card.replaces.manifest?.version ?? '' })}</div>}
                <div className="lf-packs-row-inline">
                  <span>{t('packManager.installFor')}</span>
                  <label><input type="radio" name="scope" checked={scope === 'user'} onChange={() => setScope('user')} />{' '}{t('packManager.allMyProjects')}</label>
                  <label><input type="radio" name="scope" checked={scope === 'project'} disabled={!hasProject} onChange={() => setScope('project')} />{' '}{t('packManager.thisProjectOnly')}</label>
                </div>
                {error && <div className="lf-packs-err" role="alert">{error}</div>}
                <div className="lf-packs-card-foot">
                  <button type="button" className="lf-packs-btn" onClick={() => { setCard(null); setError(''); }}>{t('common.cancel')}</button>
                  <button type="button" className="lf-packs-btn lf-packs-primary" disabled={busy}
                    onClick={() => void act(() => api.install(card.folder, scope, !!card.replaces)).then((ok) => ok && setCard(null))}>
                    {card.replaces ? t('packManager.replace') : t('packManager.install2')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="lf-packs-card-title">{t('packManager.thisFolderIsNotA')}</div>
                <div className="lf-packs-err">{card.error}</div>
                <div className="lf-packs-card-foot"><button type="button" className="lf-packs-btn" onClick={() => setCard(null)}>{t('common.ok')}</button></div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

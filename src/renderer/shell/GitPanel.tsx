// Sidebar Git panel: status, stage per file, commit, history, and "open this version in Compare".
// Self-contained: the shell provides `api` (backed by main's git.ts over IPC). Shows nothing outside a git repo.
import { useCallback, useEffect, useState } from 'react';
import type { CommitInfo, FileStatus } from '../../shared/git-types';
import './shell-panels.css';
import { t } from '../i18n';

export interface GitPanelApi {
  isRepo(): Promise<boolean>;
  status(): Promise<FileStatus[]>;
  stage(paths: string[]): Promise<void>;
  unstage(paths: string[]): Promise<void>;
  commit(message: string): Promise<void>;
  log(path?: string): Promise<CommitInfo[]>;
}

export interface GitPanelProps {
  api: GitPanelApi;
  /** Open a version of a file in the Compare window against the working copy. `rev` is a commit id, or 'HEAD'. */
  onCompare: (path: string, rev: string) => void;
  /** Project > Set Up Git Merge. The button shows only when this is given. */
  onSetUpMerge?: () => void;
  /** Bump to refresh after saves. */
  refreshKey?: number;
}

const flagText = (c: string): string => (c === '?' ? 'U' : c === ' ' ? '' : c);
const fileName = (p: string): string => p.split('/').pop() ?? p;

export function GitPanel({ api, onCompare, onSetUpMerge, refreshKey = 0 }: GitPanelProps): JSX.Element | null {
  const [repo, setRepo] = useState<boolean | null>(null);
  const [files, setFiles] = useState<FileStatus[]>([]);
  const [history, setHistory] = useState<CommitInfo[]>([]);
  const [message, setMessage] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (path: string | null) => {
    try {
      const ok = await api.isRepo();
      setRepo(ok);
      if (!ok) return;
      setFiles(await api.status());
      setHistory(await api.log(path ?? undefined));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [api]);

  useEffect(() => { void refresh(picked); }, [refresh, picked, refreshKey]);

  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true);
    try { await fn(); setError(''); } catch (e) { setError((e as Error).message); }
    setBusy(false);
    await refresh(picked);
  };

  if (!repo) return null;
  const staged = files.filter((f) => f.staged !== ' ' && f.staged !== '?');
  const canCommit = staged.length > 0 && message.trim() !== '' && !busy;

  return (
    <div className="lf-git" data-testid="git-panel">
      <div className="lf-git-sec">
        <h3 className="lf-git-h">
          <span>{t('gitPanel.changes', { count: files.length })}</span>
          {onSetUpMerge && <button type="button" className="lf-git-link" onClick={onSetUpMerge}>{t('gitPanel.setUpMerge')}</button>}
        </h3>
        {files.length === 0 ? <div className="lf-git-empty">{t('gitPanel.nothingChanged')}</div> : (
          <ul className="lf-git-files">
            {files.map((f) => {
              const isStaged = f.staged !== ' ' && f.staged !== '?';
              return (
                <li key={f.path}>
                  <input type="checkbox" aria-label={t('gitPanel.stage', { path: f.path })} checked={isStaged} disabled={busy}
                    onChange={() => void run(() => (isStaged ? api.unstage([f.path]) : api.stage([f.path])))} />
                  <span className="lf-git-flag" data-k={isStaged ? f.staged : f.unstaged}>{flagText(isStaged ? f.staged : f.unstaged)}</span>
                  <span className="lf-git-path" title={f.path} onClick={() => setPicked(picked === f.path ? null : f.path)} style={{ cursor: 'pointer' }}>{f.path}</span>
                  {/\.lfp$/.test(f.path) && f.staged !== '?' && f.staged !== 'A' && (
                    <button type="button" className="lf-git-link" onClick={() => onCompare(f.path, 'HEAD')}>{t('common.compare')}</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="lf-git-sec">
        <textarea className="lf-git-msg" placeholder={t('gitPanel.commitMessage')} aria-label={t('gitPanel.commitMessage')} value={message} onChange={(e) => setMessage(e.target.value)} />
        <div className="lf-git-row">
          <button type="button" className="lf-cmp-btn" disabled={!canCommit}
            onClick={() => void run(async () => { await api.commit(message); setMessage(''); })}>
            {staged.length ? t('gitPanel.commitFiles', { count: staged.length }) : t('gitPanel.commit')}
          </button>
        </div>
      </div>
      {error && <div className="lf-git-err" role="alert">{error}</div>}
      <div className="lf-git-sec">
        <h3 className="lf-git-h">
          <span>{picked ? t('gitPanel.historyOf', { name: fileName(picked) }) : t('gitPanel.history')}</span>
          {picked && <button type="button" className="lf-git-link" onClick={() => setPicked(null)}>{t('gitPanel.allFiles')}</button>}
        </h3>
        {history.length === 0 ? <div className="lf-git-empty">{t('gitPanel.noCommitsYet')}</div> : (
          <ul className="lf-git-hist">
            {history.map((c) => (
              <li key={c.hash}>
                <span className="lf-git-subject" title={`${c.subject}\n${c.author}, ${c.date}`}>{c.subject}</span>
                <span className="lf-git-meta">{c.short}</span>
                {picked && <button type="button" className="lf-git-link" onClick={() => onCompare(picked, c.hash)}>{t('common.compare')}</button>}
              </li>
            ))}
          </ul>
        )}
        {!picked && history.length > 0 && <div className="lf-git-meta" style={{ marginTop: 6 }}>{t('gitPanel.selectAFileAboveTo')}</div>}
      </div>
    </div>
  );
}

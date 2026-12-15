/** Shown when no program is open: start a program or project, reopen recent work, examples, templates, a first steps card. */
import { useEffect, useState } from 'react';
import { useHelp } from '../help/store';
import { useMirror } from '../store/mirror';
import { useShellUi } from './shell-ui';
import { t } from '../i18n';

/** The recent list the start screen shows: newest first, at most `max`, with a display name and folder. */
export function recentRows(paths: string[], max = 8): { path: string; name: string; folder: string; project: boolean }[] {
  return paths.slice(0, max).map((path) => {
    const slash = path.lastIndexOf('/');
    const file = path.slice(slash + 1);
    const project = /\.lfproj$/i.test(file);
    return { path, name: file.replace(/\.(lfp|lfproj|lfclass)$/i, ''), folder: slash > 0 ? path.slice(0, slash) : '', project };
  });
}

const report = (p: Promise<{ ok: boolean; error?: string }>) =>
  void p.then((r) => !r.ok && r.error && useMirror.getState().toast(r.error, 'bad'));

export function Welcome(): JSX.Element {
  const [recent, setRecent] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void window.lf.recent?.list().then((r) => live && setRecent(r), () => live && setRecent([]));
    return () => {
      live = false;
    };
  }, []);
  const rows = recentRows(recent ?? []);
  return (
    <div className="lf-welcome">
      <div className="lf-welcome-card lf-start" data-testid="start-screen">
        <div className="lf-welcome-title">LabFlow</div>
        <div className="lf-welcome-text">{t('welcome.buildTestProgramsAsDataflow')}</div>
        <div className="lf-welcome-actions">
          <button className="primary" onClick={() => report(window.lf.doc.create())}>{t('welcome.newProgram')}{' '}<kbd>⌘N</kbd></button>
          <button onClick={() => report(window.lf.doc.open())}>{t('welcome.open')}{' '}<kbd>⌘O</kbd></button>
          <button onClick={() => report(window.lf.project.open())}>{t('menu.file.openProject')}{' '}<kbd>⇧⌘O</kbd></button>
        </div>
        <div className="lf-start-grid">
          <section className="lf-start-recent" aria-label={t('appShell.recent')}>
            <h3>{t('appShell.recent')}</h3>
            {rows.length ? (
              <ul data-testid="start-recent">
                {rows.map((r) => (
                  <li key={r.path}>
                    <button title={r.path} onClick={() => report(window.lf.doc.open(r.path))}>
                      <span className="lf-start-name">{r.name}</span>
                      {r.project ? <span className="lf-start-tag">{t('common.project')}</span> : null}
                      <span className="lf-start-folder">{r.folder}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="lf-start-muted">{recent === null ? '' : t('appShell.noRecentFiles')}</p>}
          </section>
          <section className="lf-start-side">
            <button className="lf-start-tile" data-testid="start-examples" onClick={() => useHelp.getState().openExamples()}>
              <b>{t('appShell.examples')}</b><span>{t('appShell.examplesHint')}</span>
            </button>
            <button className="lf-start-tile" data-testid="start-templates" onClick={() => useShellUi.getState().set({ templates: true })}>
              <b>{t('appShell.templates')}</b><span>{t('appShell.templatesHint')}</span>
            </button>
            <div className="lf-start-tile lf-start-steps">
              <b>{t('appShell.gettingStarted')}</b>
              <ol>
                <li>{t('appShell.step1')}</li>
                <li>{t('appShell.step2')}</li>
                <li>{t('appShell.step3')}</li>
              </ol>
              <button className="lf-start-link" data-testid="start-guide" onClick={() => useHelp.getState().openHelp({ guide: 'getting-started' })}>{t('appShell.readTheGuide')}</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

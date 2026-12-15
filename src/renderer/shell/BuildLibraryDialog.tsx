// Shell integration 3: Tools > Build Packed Library…. Choose the project programs callers may use, a name and
// a version; main asks where to save and writes the .lfpack-lib.
import { useState } from 'react';
import { useMirror } from '../store/mirror';
import { useShellUi } from './shell-ui';
import './shell3.css';
import { t } from '../i18n';

export function BuildLibraryDialog(): JSX.Element {
  const project = useMirror((s) => s.project);
  const programs = (project?.doc.programs ?? []).filter((p) => p.endsWith('.lfp'));
  const [name, setName] = useState(project?.doc.name ?? t('buildLibraryDialog.library'));
  const [version, setVersion] = useState('1.0.0');
  const [chosen, setChosen] = useState<string[]>(programs);
  const [includeSource, setIncludeSource] = useState(false);
  const [error, setError] = useState('');
  const close = () => useShellUi.getState().set({ buildLibrary: false });
  const build = async () => {
    const r = await window.lf.classes.buildLibrary({ name, libraryVersion: version, programs: chosen, includeSource });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    if (r.value === null) return;
    close();
    useMirror.getState().toast(t('buildLibraryDialog.built', { name: r.value.split('/').pop() }));
  };
  return (
    <div className="lf-modal-backdrop">
      <div className="lf-modal wide" role="dialog" aria-label={t('buildLibraryDialog.buildPackedLibrary')} data-testid="build-library-dialog">
        <div className="lf-modal-title">{t('buildLibraryDialog.buildPackedLibrary')}</div>
        <div className="lf-tpl-fields">
          <label><span>{t('common.name')}</span><input value={name} aria-label={t('buildLibraryDialog.libraryName')} onChange={(e) => setName(e.target.value)} /></label>
          <label><span>{t('buildLibraryDialog.version')}</span><input value={version} aria-label={t('buildLibraryDialog.libraryVersion')} onChange={(e) => setVersion(e.target.value)} /></label>
        </div>
        <div className="lf-lib-label">{t('buildLibraryDialog.programsCallersMayUse')}</div>
        <ul className="lf-lib-programs">
          {programs.map((p) => (
            <li key={p}>
              <label>
                <input type="checkbox" checked={chosen.includes(p)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, p] : chosen.filter((x) => x !== p))} />
                {p}
              </label>
            </li>
          ))}
          {!programs.length ? <li className="lf-set-empty">{t('buildLibraryDialog.theProjectHasNoPrograms')}</li> : null}
        </ul>
        <label className="lf-lib-source">
          <input type="checkbox" checked={includeSource} onChange={(e) => setIncludeSource(e.target.checked)} />
          {t('buildLibraryDialog.includeTheProgramSourcesIn')}
        </label>
        {error ? <div className="lf-tpl-error" role="alert">{error}</div> : null}
        <div className="lf-modal-buttons">
          <button onClick={close}>{t('common.cancel')}</button>
          <button className="primary" disabled={!chosen.length || !name.trim()} onClick={() => void build()}>{t('buildLibraryDialog.build')}</button>
        </div>
      </div>
    </div>
  );
}

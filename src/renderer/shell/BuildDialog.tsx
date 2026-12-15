// Build Application: edit a project's app builds and start one. The shell passes `onBuild`, which asks
// main to run buildApp; this dialog only edits the build entries and shows the result.
import { useState } from 'react';
import type { ProjectDoc } from '../../shared/model/types';
import './build-dialog.css';
import { t } from '../i18n';

export type BuildSpec = NonNullable<ProjectDoc['builds']>[number];

export interface BuildDialogProps {
  project: ProjectDoc;
  /** Pack ids the user can bundle (project and user packs). */
  packs: string[];
  /** Saves the edited builds into the project (an edit to ProjectDoc.builds). */
  onSave(builds: BuildSpec[]): void;
  /** Builds one entry and resolves with the .app path; rejects with a message. */
  onBuild(build: BuildSpec): Promise<string>;
  onPickIcon?(): Promise<string | undefined>;
  onClose(): void;
}

export function newBuild(project: ProjectDoc): BuildSpec {
  const main = project.programs.find((p) => p.endsWith('.lfp')) ?? '';
  return { name: project.name || t('buildDialog.myApp'), title: project.name || t('buildDialog.myApp'), main, packs: [], version: '1.0.0' };
}

/** The problem that keeps a build from starting, or null. */
export function buildProblem(b: BuildSpec): string | null {
  if (!b.name.trim()) return t('buildDialog.giveTheAppAName');
  if (/[/:]/.test(b.name)) return t('buildDialog.nameCannotContain');
  if (!b.main) return t('buildDialog.chooseTheMainProgram');
  if (!/^\d+(\.\d+){0,2}$/.test(b.version)) return t('buildDialog.versionMustLookLike');
  return null;
}

export function BuildDialog(p: BuildDialogProps): JSX.Element {
  const [builds, setBuilds] = useState<BuildSpec[]>(p.project.builds?.length ? p.project.builds : [newBuild(p.project)]);
  const [sel, setSel] = useState(0);
  const [state, setState] = useState<{ busy: boolean; result?: string; error?: string }>({ busy: false });
  const b = builds[sel];
  const update = (patch: Partial<BuildSpec>) => setBuilds((all) => all.map((x, i) => (i === sel ? { ...x, ...patch } : x)));
  const problem = buildProblem(b);
  const programs = p.project.programs.filter((x) => x.endsWith('.lfp'));

  const build = async () => {
    p.onSave(builds);
    setState({ busy: true });
    try {
      setState({ busy: false, result: await p.onBuild(b) });
    } catch (e) {
      setState({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="lf-modal-backdrop" role="dialog" aria-label={t('buildDialog.buildApplication')}>
      <div className="lf-build">
        <header className="lf-build-head">{t('buildDialog.buildApplication')}</header>
        <div className="lf-build-body">
          <nav className="lf-build-list" aria-label={t('buildDialog.builds')}>
            {builds.map((x, i) => (
              <button key={i} className={i === sel ? 'on' : ''} onClick={() => setSel(i)}>{x.name || t('buildDialog.untitled')}</button>
            ))}
            <button className="lf-build-add" onClick={() => { setBuilds((all) => [...all, newBuild(p.project)]); setSel(builds.length); }}>{t('buildDialog.newBuild')}</button>
          </nav>
          <div className="lf-build-form">
            <label>{t('buildDialog.appName')}<input aria-label={t('buildDialog.appName')} value={b.name} onChange={(e) => update({ name: e.target.value })} /></label>
            <label>{t('buildDialog.windowTitle')}<input aria-label={t('buildDialog.windowTitle')} value={b.title} onChange={(e) => update({ title: e.target.value })} /></label>
            <label>{t('buildLibraryDialog.version')}<input aria-label={t('buildLibraryDialog.version')} value={b.version} onChange={(e) => update({ version: e.target.value })} /></label>
            <label>{t('buildDialog.mainProgram')}
              <select aria-label={t('buildDialog.mainProgram')} value={b.main} onChange={(e) => update({ main: e.target.value })}>
                {programs.length ? null : <option value="">{t('buildDialog.noProgramsInTheProject')}</option>}
                {programs.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
            <label>{t('buildDialog.iconPng')}
              <span className="lf-build-row">
                <input aria-label={t('buildDialog.icon')} value={b.icon ?? ''} placeholder={t('buildDialog.theLabflowIcon')} onChange={(e) => update({ icon: e.target.value || undefined })} />
                {p.onPickIcon ? <button onClick={() => void p.onPickIcon!().then((x) => x && update({ icon: x }))}>{t('buildDialog.choose')}</button> : null}
              </span>
            </label>
            <fieldset>
              <legend>{t('buildDialog.packsToInclude')}</legend>
              {p.packs.length ? p.packs.map((id) => (
                <label key={id} className="lf-build-check">
                  <input type="checkbox" checked={b.packs.includes(id)}
                    onChange={(e) => update({ packs: e.target.checked ? [...b.packs, id] : b.packs.filter((x) => x !== id) })} />{id}
                </label>
              )) : <span className="lf-build-muted">{t('buildDialog.noPacksInstalled')}</span>}
            </fieldset>
            <p className="lf-build-muted">{t('buildDialog.theAppOpensOnly')}</p>
          </div>
        </div>
        <footer className="lf-build-foot">
          <span className={`lf-build-status ${state.error || problem ? 'bad' : ''}`} data-testid="build-status">
            {state.busy ? t('buildDialog.building') : state.error ?? (state.result ? t('buildDialog.built', { path: state.result }) : problem ?? '')}
          </span>
          <button onClick={() => { p.onSave(builds); p.onClose(); }}>{t('common.close')}</button>
          <button className="primary" disabled={!!problem || state.busy} onClick={() => void build()}>{t('buildDialog.build')}</button>
        </footer>
      </div>
    </div>
  );
}

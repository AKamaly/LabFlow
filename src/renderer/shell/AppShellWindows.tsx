// Tools > Build Application (BuildDialog wired to main) and Help > Keyboard Shortcuts.
import { useEffect, useState } from 'react';
import type { ShortcutRow } from '../../shared/ipc';
import { canvasShortcutRows } from './canvas-shortcuts';
import { useMirror } from '../store/mirror';
import { BuildDialog, type BuildSpec } from './BuildDialog';
import { useShellUi } from './shell-ui';
import { t } from '../i18n';
import './app-shell.css';

/** `/proj/icons/a.png` relative to `/proj`: `icons/a.png`. Paths outside the project stay absolute. */
export function relativeToDir(dir: string, abs: string): string {
  const base = dir.replace(/\/+$/, '') + '/';
  return abs.startsWith(base) ? abs.slice(base.length) : abs;
}

/** Tools > Build Application: the project's builds, saved into the project, built by main. */
function BuildAppHost(): JSX.Element | null {
  const project = useMirror((s) => s.project);
  const [packs, setPacks] = useState<string[]>([]);
  const close = () => useShellUi.getState().set({ buildApp: false });
  useEffect(() => {
    void window.lf.packs.list().then((all) => setPacks(all.filter((p) => (p.scope === 'user' || p.scope === 'project') && p.manifest).map((p) => p.id)))
      .catch(() => setPacks([]));
  }, []);
  useEffect(() => {
    if (!project) close();
  }, [project]);
  if (!project) return null;
  const dir = project.path.replace(/\/[^/]*$/, '');
  return (
    <BuildDialog
      project={project.doc}
      packs={packs}
      onSave={(builds: BuildSpec[]) => void window.lf.build.save(builds).then((r) => !r.ok && useMirror.getState().toast(r.error, 'bad'))}
      onBuild={async (b) => {
        const r = await window.lf.build.run(b);
        if (!r.ok) throw new Error(r.error);
        return r.value;
      }}
      onPickIcon={async () => {
        const p = await window.lf.dialog.file('open', t('buildDialog.iconPng'), [{ name: 'PNG', extensions: ['png'] }]);
        return p ? relativeToDir(dir, p) : undefined;
      }}
      onClose={close}
    />
  );
}

/** Help > Keyboard Shortcuts: what the menu main built really binds, grouped by menu. */
function ShortcutsSheet(): JSX.Element {
  const [rows, setRows] = useState<ShortcutRow[] | null>(null);
  const [query, setQuery] = useState('');
  const close = () => useShellUi.getState().set({ shortcuts: false });
  useEffect(() => {
    void window.lf.shortcuts.list().then((r) => setRows([...r, ...canvasShortcutRows()]), () => setRows(canvasShortcutRows()));
  }, []);
  const q = query.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !q || r.label.toLowerCase().includes(q) || r.menu.toLowerCase().includes(q));
  const menus = [...new Set(shown.map((r) => r.menu))];
  return (
    <div className="lf-modal-backdrop" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="lf-modal wide lf-shortcuts" role="dialog" aria-label={t('appShell.keyboardShortcuts')} data-testid="shortcuts-sheet">
        <div className="lf-modal-title">{t('appShell.keyboardShortcuts')}</div>
        <input className="lf-modal-input" autoFocus placeholder={t('appShell.filterShortcuts')} aria-label={t('appShell.filterShortcuts')}
          value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="lf-shortcuts-body">
          {rows === null ? null : menus.length ? menus.map((m) => (
            <section key={m}>
              <h4>{m}</h4>
              <dl>
                {shown.filter((r) => r.menu === m).map((r) => (
                  <div key={`${r.label}|${r.accelerator}`} className="lf-shortcut-row"><dt>{r.label}</dt><dd><kbd>{r.accelerator}</kbd></dd></div>
                ))}
              </dl>
            </section>
          )) : <p className="lf-dock-empty">{t('appShell.noShortcutsMatch')}</p>}
        </div>
        <div className="lf-modal-buttons"><button className="primary" onClick={close}>{t('common.close')}</button></div>
      </div>
    </div>
  );
}

export function AppShellWindows(): JSX.Element {
  const buildApp = useShellUi((s) => s.buildApp);
  const shortcuts = useShellUi((s) => s.shortcuts);
  return (
    <>
      {buildApp ? <BuildAppHost /> : null}
      {shortcuts ? <ShortcutsSheet /> : null}
    </>
  );
}

import { useRun } from '../run/run-store';
import { useMirror, type BottomTab } from '../store/mirror';
import { compileErrorsFor } from './compile';
import { Probes } from '../run/Probes';
import { t as tr } from '../i18n';
import { bottomCollapsed } from './dock-prefs';

/** The errors the Errors tab lists for the active program. */
export function useDockErrors() {
  const active = useMirror((s) => s.activeDoc);
  const summary = useMirror((s) => (s.activeDoc ? s.compile[s.activeDoc] : undefined));
  const path = useMirror((s) => (s.activeDoc ? s.paths[s.activeDoc] ?? null : null));
  const all = summary && !summary.ok ? summary.errors : [];
  const own = active ? compileErrorsFor(summary, active, path).errors : [];
  return own.length ? own : all;
}

/** True while the bottom dock shows only its tab strip (dock-prefs.ts bottomCollapsed). */
export function useBottomCollapsed(): boolean {
  const errors = useDockErrors();
  const tab = useMirror((s) => s.docks.bottomTab);
  const expanded = useMirror((s) => s.docks.bottomExpanded);
  return bottomCollapsed({ tab, errorCount: errors.length, expanded });
}

/** Bottom dock: Errors (Cmd+L), Probes and Log. The run and debug stores fill Probes and Log. */
export function BottomDock(): JSX.Element {
  const tab = useMirror((s) => s.docks.bottomTab);
  const active = useMirror((s) => s.activeDoc);
  const errors = useDockErrors();
  const expanded = useMirror((s) => s.docks.bottomExpanded);
  const collapsed = useBottomCollapsed();
  const log = useRun((s) => s.log);
  const runLog = active ? log.filter((l) => l.docId === active) : log;
  const tabs: [BottomTab, string][] = [['errors', tr('bottomDock.errors', { value: errors.length ? ` (${errors.length})` : '' })], ['probes', tr('probes.probes')], ['log', tr('bottomDock.log')]];
  return (
    <section className={`lf-bottom${collapsed ? ' collapsed' : ''}`} aria-label={tr('bottomDock.errorsProbesAndLog')} data-testid="bottom-dock"
      data-collapsed={collapsed ? 'true' : 'false'}>
      <div className="lf-bottom-tabs">
        {tabs.map(([t, label]) => (
          <button key={t} className={t === tab && !collapsed ? 'on' : ''} onClick={() => {
            const m = useMirror.getState();
            m.showBottom(t);
            if (collapsed && t === 'errors') m.setBottomExpanded(true);
          }}>{label}</button>
        ))}
        {collapsed ? <span className="lf-bottom-note">{active ? tr('bottomDock.noErrors') : tr('bottomDock.openAProgramToSee')}</span> : null}
        <span className="lf-grow" />
        {tab === 'errors' && !errors.length ? (
          <button title={expanded ? tr('appShell.foldDock') : tr('appShell.unfoldDock')} aria-label={expanded ? tr('appShell.foldDock') : tr('appShell.unfoldDock')}
            className="lf-bottom-fold" data-testid="bottom-fold" aria-expanded={!collapsed} onClick={() => useMirror.getState().setBottomExpanded(!expanded)}>{collapsed ? '▴' : '▾'}</button>
        ) : null}
        <button title={tr('bottomDock.hide')} onClick={() => useMirror.getState().toggleDock('bottom', false)}>×</button>
      </div>
      {collapsed ? null : <div className="lf-bottom-body">
        {tab === 'errors' ? (
          errors.length ? (
            <ul className="lf-errors">
              {errors.map((e, i) => (
                <li key={i} onClick={() => active && e.nodeId && useMirror.getState().select({ kind: 'diagram', docId: active, items: [{ frame: e.frame, id: e.nodeId, type: 'node' }] })}>
                  <span className="lf-err-code">{e.code}</span>{e.message}
                </li>
              ))}
            </ul>
          ) : <div className="lf-dock-empty">{active ? tr('bottomDock.noErrors') : tr('bottomDock.openAProgramToSee')}</div>
        ) : tab === 'probes' ? (
          <Probes />
        ) : runLog.length ? (
          <ul className="lf-log" data-testid="run-log">
            {runLog.map((l, i) => (
              <li key={i} className={l.tone}>{new Date(l.at).toLocaleTimeString()}  {l.text}</li>
            ))}
          </ul>
        ) : (
          <div className="lf-dock-empty">{tr('bottomDock.theRunLogAppearsHere')}</div>
        )}
      </div>}
    </section>
  );
}

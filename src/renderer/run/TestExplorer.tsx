// The Test Explorer: every *.test.lfp program as a tree, with its checks underneath. Self-contained: the shell runs
// runTests() in the engine and passes the report in. Clicking a failed check jumps to its node.
import { useState } from 'react';
import type { TestCheck, TestProgramResult, TestReport } from '../../engine/testing/runner';
import './run-panels.css';
import { t } from '../i18n';

export interface TestExplorerProps {
  /** Test programs in the project (paths ending in .test.lfp). */
  programs: string[];
  report: TestReport | null;
  /** The path being run now, or 'all'. Null when idle. */
  running?: string | null;
  onRunAll: () => void;
  onRun: (path: string) => void;
  /** Jump to the check's node: open `program`, go to `path` (frame), select `nodeId`. */
  onSelect: (programPath: string, check: TestCheck) => void;
}

const base = (p: string): string => p.split('/').pop() ?? p;

export function TestExplorer({ programs, report, running = null, onRunAll, onRun, onSelect }: TestExplorerProps): JSX.Element {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const byPath = new Map((report?.programs ?? []).map((p) => [p.path, p]));
  const failed = (report?.programs ?? []).filter((p) => p.status !== 'pass').length;
  const isOpen = (p: TestProgramResult | undefined, path: string): boolean => open[path] ?? (p !== undefined && p.status !== 'pass');
  const busy = running !== null;

  return (
    <section className="lf-rp" aria-label={t('common.testExplorer')}>
      <header className="lf-rp-head">
        <span className="lf-rp-title">{t('common.tests')}</span>
        <span className="lf-rp-summary">
          {programs.length === 0 ? t('testExplorer.noTestPrograms') : !report ? t('testExplorer.testProgramCount', { count: programs.length })
            : failed === 0 ? t('testExplorer.allPassed', { count: report.programs.length }) : t('testExplorer.ofNeedAttention', { failed, count: report.programs.length })}
        </span>
        <button type="button" className="lf-rp-btn" data-primary="true" disabled={busy || programs.length === 0} onClick={onRunAll}>
          {running === 'all' ? t('testExplorer.running') : t('testExplorer.runAll')}
        </button>
      </header>
      <div className="lf-rp-body">
        {programs.length === 0 && <div className="lf-rp-none">{t('testExplorer.nameAProgramWithThe')}</div>}
        <ul className="lf-rp-list">
          {programs.map((path) => {
            const r = byPath.get(path);
            const state = running === path || running === 'all' ? 'running' : r?.status ?? 'idle';
            const expanded = isOpen(r, path);
            return (
              <li key={path}>
                <div className="lf-rp-row" data-static="true" onClick={() => setOpen((cur) => ({ ...cur, [path]: !expanded }))} role="button" aria-expanded={expanded}>
                  <span className="lf-rp-dot" data-k={state === 'error' ? 'fail' : state} aria-label={state} />
                  <span className="lf-rp-name" title={path}>{base(path)}</span>
                  {r && <span className="lf-rp-time">{r.durationMs} ms</span>}
                  <button type="button" className="lf-rp-play" disabled={busy} onClick={(e) => { e.stopPropagation(); onRun(path); }}>{t('testExplorer.run')}</button>
                </div>
                {expanded && r?.error && <div className="lf-rp-error">{r.error}</div>}
                {expanded && r?.checks.map((c, i) => (
                  <div key={i} className="lf-rp-row lf-rp-nest" data-static={c.pass || !c.nodeId} onClick={() => !c.pass && c.nodeId && onSelect(path, c)}>
                    <span className="lf-rp-dot" data-k={c.pass ? 'pass' : 'fail'} aria-label={c.pass ? t('testExplorer.passed') : t('testExplorer.failed')} />
                    <div className="lf-rp-main">
                      <div className="lf-rp-msg">{c.name}</div>
                      <div className="lf-rp-detail">{c.detail}</div>
                    </div>
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

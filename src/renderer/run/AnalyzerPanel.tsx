// The Analyzer panel (Tools > Analyze Project). Self-contained: the shell runs analyze() and passes the findings in.
// Clicking a finding calls onSelect, and the shell opens that program, frame and node.
import { useMemo, useState } from 'react';
import type { Finding, Severity } from '../../engine/analyzer/rules';
import './run-panels.css';
import { t } from '../i18n';

export interface AnalyzerPanelProps {
  findings: Finding[] | null;
  /** Select the finding's node: open `program`, go to `frame`, select `nodeId` (when given). */
  onSelect: (finding: Finding) => void;
  /** Tools > Analyze Project. The button shows only when this is given. */
  onAnalyze?: () => void;
  busy?: boolean;
}

const SEVERITIES: Severity[] = ['error', 'warning', 'info'];
const LABEL: Record<Severity, string> = { error: t('analyzerPanel.errors'), warning: t('analyzerPanel.warnings'), info: t('analyzerPanel.info') };
const base = (p: string): string => p.split('/').pop() ?? p;

export function AnalyzerPanel({ findings, onSelect, onAnalyze, busy = false }: AnalyzerPanelProps): JSX.Element {
  const [shown, setShown] = useState<Set<Severity>>(new Set(SEVERITIES));
  const [picked, setPicked] = useState<number | null>(null);
  const counts = useMemo(() => {
    const c: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
    for (const f of findings ?? []) c[f.severity]++;
    return c;
  }, [findings]);
  const groups = useMemo(() => {
    const m = new Map<string, { f: Finding; i: number }[]>();
    (findings ?? []).forEach((f, i) => {
      if (!shown.has(f.severity)) return;
      (m.get(f.program) ?? m.set(f.program, []).get(f.program)!).push({ f, i });
    });
    return [...m.entries()];
  }, [findings, shown]);

  const toggle = (s: Severity): void => setShown((cur) => {
    const next = new Set(cur);
    if (next.has(s)) next.delete(s); else next.add(s);
    return next;
  });

  return (
    <section className="lf-rp" aria-label={t('common.analyzer')}>
      <header className="lf-rp-head">
        <span className="lf-rp-title">{t('common.analyzer')}</span>
        <span className="lf-rp-summary">
          {findings === null ? t('analyzerPanel.notRunYet') : findings.length === 0 ? t('analyzerPanel.noFindings') : t('analyzerPanel.errorsWarnings', { findings: t('analyzerPanel.findingCount', { count: findings.length }), errors: t('common.errorCount', { count: counts.error }), warnings: t('analyzerPanel.warningCount', { count: counts.warning }) })}
        </span>
        {onAnalyze && <button type="button" className="lf-rp-btn" data-primary="true" disabled={busy} onClick={onAnalyze}>{busy ? t('analyzerPanel.analyzing') : t('common.analyzeProject')}</button>}
      </header>
      {findings !== null && findings.length > 0 && (
        <div className="lf-rp-filters">
          {SEVERITIES.map((s) => (
            <button key={s} type="button" className="lf-rp-chip" aria-pressed={shown.has(s)} onClick={() => toggle(s)}>{LABEL[s]} {counts[s]}</button>
          ))}
        </div>
      )}
      <div className="lf-rp-body">
        {findings === null && <div className="lf-rp-none">{t('analyzerPanel.runToolsAnalyzeProjectTo')}</div>}
        {findings !== null && findings.length === 0 && <div className="lf-rp-none">{t('analyzerPanel.theAnalyzerFoundNothingTo')}</div>}
        {groups.map(([program, rows]) => (
          <div key={program}>
            <h4 className="lf-rp-group" title={program}>{base(program)}</h4>
            <ul className="lf-rp-list">
              {rows.map(({ f, i }) => (
                <li key={i} className="lf-rp-row" data-selected={picked === i} onClick={() => { setPicked(i); onSelect(f); }}>
                  <span className="lf-rp-dot" data-k={f.severity} aria-label={f.severity} />
                  <div className="lf-rp-main">
                    <div className="lf-rp-msg">{f.message}</div>
                    <div className="lf-rp-rule">{f.rule}{f.frame ? t('analyzerPanel.in', { frame: f.frame }) : ''}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

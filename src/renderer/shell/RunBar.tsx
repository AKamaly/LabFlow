import { diagramBus } from '../diagram/context';
import { runState } from '../run/run-state';
import { useRun } from '../run/run-store';
import { useDebug } from '../run/debug-store';
import { useMirror } from '../store/mirror';
import { runCommand } from './commands';
import { SurfaceToggle } from './Tabs';
import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { runAnnouncement, type RunSeen } from './run-announce';

/** The run toolbar above the canvas. Run is enabled only when the last compile is clean. */
export function RunBar({ docId }: { docId: string }): JSX.Element {
  const summary = useMirror((s) => s.compile[docId]);
  const run = useRun((s) => s.byDoc[docId]);
  const state = runState(summary, run?.engine ?? 'idle');
  const broken = state === 'broken';
  const busy = state === 'running' || state === 'paused';
  const continuous = !!run?.continuous && busy;
  const errors = summary && !summary.ok ? summary.errors.length : 0;
  // I21: Highlight Flow shows pressed; Pause shows active while the engine is paused at a node.
  const highlight = useDebug((s) => s.highlight);
  // Minor 15: this doc's run only (another program can be paused at the same time).
  const paused = useDebug((s) => !!run?.runId && !!s.pausedRuns[run.runId]) || state === 'paused';
  const btn = (label: string, title: string, onClick: () => void, extra = '', disabled = false, testId?: string) => (
    <button className={`lf-tool ${extra}`} title={title} aria-label={title} onClick={onClick} disabled={disabled} data-testid={testId}>{label}</button>
  );
  // The live region says when the program starts, stops, fails or is aborted.
  const [said, setSaid] = useState('');
  const prev = useRef<RunSeen>({ busy, paused: state === 'paused', last: run?.lastStatus });
  useEffect(() => {
    const text = runAnnouncement(prev.current, { busy, paused: state === 'paused', last: run?.lastStatus, runId: run?.lastRunId });
    prev.current = { busy, paused: state === 'paused', last: run?.lastStatus };
    if (text) setSaid(text);
  }, [busy, state, run?.lastStatus, run?.lastRunId]);
  const status = busy ? (state === 'paused' ? t('runBar.paused') : continuous ? t('runBar.runningContinuously') : t('runBar.running'))
    : broken ? (summary ? t('common.errorCount', { count: errors }) : '')
      : run?.lastStatus === 'error' ? t('runBar.lastRunFailed') : run?.lastStatus === 'aborted' ? t('runBar.aborted') : summary ? t('runBar.ready') : '';
  return (
    <div className="lf-runbar" data-run-state={state}>
      {btn(broken ? '▶̸' : '▶', broken ? t('runBar.runTheProgramHasErrors') : t('runBar.runCmdR'), () =>
        broken ? useMirror.getState().showBottom('errors') : void runCommand('run.run'),
      `${broken ? 'broken' : 'run'} ${busy && !continuous ? 'on' : ''}`, busy, 'run-button')}
      {btn('⟳', t('runBar.runContinuouslyCmdShiftR'), () => void runCommand('run.continuous'), continuous ? 'on' : '', busy || broken)}
      {btn('❚❚', paused ? t('runBar.resumeCmdAltP') : t('runBar.pauseCmdAltP'), () => void runCommand('run.pause'), paused ? 'on paused' : '', !busy, 'pause-button')}
      {btn('■', t('runBar.abortCmd'), () => void runCommand('run.abort'), '', !busy, 'abort-button')}
      <span className="lf-sep" />
      {btn('◎', t('runBar.highlightFlowCmdShiftH'), () => void runCommand('run.highlight'), highlight ? 'on' : '', false, 'highlight-button')}
      {btn('↓', t('runBar.stepIntoF7'), () => void runCommand('run.stepInto'), '', broken, 'step-into-button')}
      {btn('↷', t('runBar.stepOverF6'), () => void runCommand('run.stepOver'), '', broken, 'step-over-button')}
      {btn('↑', t('runBar.stepOutF8'), () => void runCommand('run.stepOut'), '', broken || !busy, 'step-out-button')}
      <span className="lf-sep" />
      {btn('−', t('runBar.zoomOutCmd'), () => diagramBus.emit('zoomOut'))}
      {btn('+', t('runBar.zoomInCmd'), () => diagramBus.emit('zoomIn'))}
      {btn('⤢', t('runBar.zoomToFitCmd9'), () => diagramBus.emit('zoomFit'))}
      <span className="lf-grow" />
      <span className={`lf-status ${busy ? 'running' : broken && summary ? 'bad' : summary ? 'ok' : ''}`} data-testid="run-status">{status}</span>
      <SurfaceToggle docId={docId} />
      <span className="lf-sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="run-live">{said}</span>
    </div>
  );
}

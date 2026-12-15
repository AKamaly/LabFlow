// The run toolbar on each Classic window. Panel: Run, Run Continuously, Abort, Pause. Diagram adds
// Highlight Flow, Retain Wire Values, the step buttons and Clean Up. Glyphs are LabFlow's own.
import type { Surface } from '../../shared/classic';
import { Glyph, ProgramMark, type GlyphName } from '../glyphs/classic';
import { useDebug } from '../run/debug-store';
import { runState } from '../run/run-state';
import { abortRun, startRun, togglePause, useRun } from '../run/run-store';
import { runCommand } from '../shell/commands';
import { useMirror } from '../store/mirror';
import { useClassic } from './store';
import { t } from '../i18n';

export function ClassicToolbar({ docId, surface, win }: { docId: string; surface: Surface; win: string }): JSX.Element {
  const summary = useMirror((s) => s.compile[docId]);
  const run = useRun((s) => s.byDoc[docId]);
  const highlight = useDebug((s) => s.highlight);
  const retain = useClassic((s) => s.retain);
  const state = runState(summary, run?.engine ?? 'idle');
  const broken = state === 'broken';
  const busy = state === 'running' || state === 'paused';
  const continuous = !!run?.continuous && busy;
  const errors = summary && !summary.ok ? summary.errors.length : 0;

  // Debug commands act on the active doc, so make this window's doc active first.
  const cmd = (c: Parameters<typeof runCommand>[0]) => () => {
    useMirror.getState().setActive(docId);
    void runCommand(c);
  };
  const btn = (glyph: GlyphName, title: string, onClick: () => void, opts: { on?: boolean; disabled?: boolean; testId?: string; tone?: string } = {}) => (
    <button type="button" className={`lf-cw-btn ${opts.on ? 'on' : ''} ${opts.tone ?? ''}`} title={title} aria-label={title}
      aria-pressed={opts.on ?? undefined} disabled={opts.disabled} onClick={onClick} data-testid={opts.testId}>
      <Glyph name={glyph} />
    </button>
  );
  const status = busy ? (state === 'paused' ? t('runBar.paused') : continuous ? t('runBar.runningContinuously') : t('runBar.running'))
    : broken ? (summary ? t('common.errorCount', { count: errors }) : '')
      : run?.lastStatus === 'error' ? t('runBar.lastRunFailed') : run?.lastStatus === 'aborted' ? t('runBar.aborted') : summary ? t('runBar.ready') : '';

  return (
    <div className="lf-cw-toolbar" role="toolbar" aria-label={surface === 'panel' ? t('classicToolbar.panelToolbar') : t('classicToolbar.diagramToolbar')} data-run-state={state}>
      {btn(broken ? 'runBroken' : 'run', broken ? t('runBar.runTheProgramHasErrors') : t('testExplorer.run'),
        () => (broken ? useMirror.getState().showBottom('errors') : void startRun(docId)),
        { on: busy && !continuous, disabled: busy, testId: 'classic-run', tone: broken ? 'broken' : 'go' })}
      {btn('runContinuous', t('classicToolbar.runContinuously'), () => void startRun(docId, true), { on: continuous, disabled: busy || broken })}
      {btn('abort', t('classicToolbar.abort'), () => abortRun(docId), { disabled: !busy, tone: 'stop', testId: 'classic-abort' })}
      {btn('pause', state === 'paused' ? t('classicToolbar.resume') : t('classicToolbar.pause'), () => togglePause(docId), { on: state === 'paused', disabled: !busy })}
      {surface === 'diagram' ? (
        <>
          <span className="lf-cw-sep" />
          {btn('highlight', t('classicToolbar.highlightFlow'), cmd('run.highlight'), { on: highlight })}
          {btn('retain', t('classicToolbar.retainWireValues'), () => useClassic.getState().toggleRetain(), { on: retain })}
          {btn('stepInto', t('classicToolbar.stepInto'), cmd('run.stepInto'), { disabled: broken })}
          {btn('stepOver', t('classicToolbar.stepOver'), cmd('run.stepOver'), { disabled: broken })}
          {btn('stepOut', t('classicToolbar.stepOut'), cmd('run.stepOut'), { disabled: broken || !busy })}
          <span className="lf-cw-sep" />
          {btn('cleanUp', t('classicToolbar.cleanUpDiagram'), cmd('edit.cleanUp'))}
        </>
      ) : null}
      <span className="lf-cw-sep" />
      {btn('tools', t('classicToolbar.toolsPalette'), () => useClassic.getState().openTools(win, { x: 12, y: 8 }))}
      <span className="lf-cw-grow" />
      <span className={`lf-cw-status ${busy ? 'running' : broken && summary ? 'bad' : summary ? 'ok' : ''}`} data-testid="classic-status">{status}</span>
      {btn('help', t('classicToolbar.help'), cmd('help.help'))}
      <ProgramMark connector={surface === 'panel'} />
    </div>
  );
}

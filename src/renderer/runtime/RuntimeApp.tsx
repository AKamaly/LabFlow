// The runtime surface of a built app: only the main program's panel. No editor, no docks.
// Main opens the program; this runs it once its compile is clean. Main quits when the run stops. A failed run stays
// on screen with its error.
import '../theme/tokens.css';
import '../shell/shell.css';
import './runtime.css';
import { useEffect, useRef } from 'react';
import { onEngineEvent, startRun, useRun } from '../run/run-store';
import { useCompileOnEdit } from '../shell/compile';
import { Overlays } from '../shell/Overlays';
import { PanelSurface } from '../shell/PanelSlot';
import { useCatalog } from '../store/catalog';
import { useMirror } from '../store/mirror';
import { runtimeStep } from './runtime-flow';
import { t } from '../i18n';

function useRuntimeWiring(): void {
  useEffect(() => {
    const offDoc = window.lf.doc.onEvent((e) => useMirror.getState().applyEvent(e));
    const offEngine = window.lf.engine.onEvent(onEngineEvent);
    void window.lf.doc.list().then((docs) => docs.forEach((d) => useMirror.getState().applyEvent({ t: 'opened', ...d })));
    void useCatalog.getState().load();
    return () => {
      offDoc();
      offEngine();
    };
  }, []);
  useCompileOnEdit();
}

export function RuntimeApp(): JSX.Element {
  useRuntimeWiring();
  const active = useMirror((s) => s.activeDoc);
  const compile = useMirror((s) => (s.activeDoc ? s.compile[s.activeDoc] : undefined));
  const run = useRun((s) => (active ? s.byDoc[active] : undefined));
  const lastError = useRun((s) => [...s.log].reverse().find((l) => l.docId === active && l.tone === 'bad')?.text);
  const started = useRef(false);
  const step = runtimeStep({ compile, started: started.current, engine: run?.engine ?? 'idle', lastStatus: run?.lastStatus });

  useEffect(() => {
    if (!active) return;
    if (step === 'start') {
      started.current = true;
      useMirror.getState().setViewMode(active, 'panel');
      void startRun(active);
    }
    // On 'close' main quits the app (it sees the run finish); nothing to do here.
  }, [active, step]);

  const status = step === 'broken' ? t('runtime.hasErrors')
    : step === 'showError' ? (lastError ?? t('runtime.stoppedWithError'))
      : step === 'running' ? t('runtime.running') : step === 'close' ? t('runtime.finished') : t('runtime.starting');
  return (
    <div className="lf-runtime" data-testid="runtime">
      <div className="lf-runtime-titlebar" />
      <div className="lf-runtime-body">{active ? <PanelSurface docId={active} /> : null}</div>
      <div className={`lf-runtime-status ${step === 'broken' || step === 'showError' ? 'bad' : ''}`} data-testid="runtime-status">{status}</div>
      <Overlays />
    </div>
  );
}

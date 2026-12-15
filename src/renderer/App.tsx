// The LabFlow shell tabs on top; project sidebar left; run bar, canvas and bottom dock
// in the centre; the Inspector floats over the canvas.
import './theme/tokens.css';
import './shell/shell.css';
import { useEffect } from 'react';
import { DiagramEditor } from './diagram/DiagramEditor';
import { Inspector } from './inspector/Inspector';
import { onEngineEvent } from './run/run-store';
import { useDebug } from './run/debug-store';
import type { RendererEngineRequest } from '../shared/ipc';
import { onShellEvent, Overlays } from './shell/Overlays';
import { FindSlot, ShellWindows } from './shell/ShellWindows';
import { HelpSurfaces } from './shell/HelpSurfaces';
import { BottomDock } from './shell/BottomDock';
import { runCommand } from './shell/commands';
import { useCompileOnEdit } from './shell/compile';
import { PanelSurface } from './shell/PanelSlot';
import { RunBar } from './shell/RunBar';
import { Sidebar } from './shell/Sidebar';
import { Tabs } from './shell/Tabs';
import { AccountBar } from './shell/AccountBar';
import { Toasts } from './shell/Toasts';
import { Welcome } from './shell/Welcome';
import { useCatalog } from './store/catalog';
import { useMirror } from './store/mirror';
// The Classic layout (separate panel and diagram windows).
import { ClassicHome } from './classic/ClassicHome';
import { ClassicHost } from './classic/ClassicHost';
import { classicCommand } from './classic/commands';
import { useClassic } from './classic/store';
import { ErrorBoundary } from './shell/ErrorBoundary';
import { useShellUi } from './shell/shell-ui';
// Window title, dock sizes.
import { useBottomCollapsed } from './shell/BottomDock';
import { t } from './i18n';
import './shell/app-shell.css';

/**
 * The window title names the active program (Mission Control, the Window menu, the Dock). In Classic the
 * program's own panel and diagram windows carry its name, so the home window stays "LabFlow".
 */
function useWindowTitle(classic: boolean): void {
  const name = useMirror((s) => (s.activeDoc ? s.docs[s.activeDoc]?.name : undefined));
  useEffect(() => {
    document.title = name && !classic ? t('appShell.windowTitle', { name }) : 'LabFlow';
  }, [name, classic]);
}
import { UpdateNotice } from './updater/UpdateNotice';

function useShellWiring(): void {
  useEffect(() => {
    const m = useMirror.getState();
    const offDoc = window.lf.doc.onEvent((e) => useMirror.getState().applyEvent(e));
    const offMenu = window.lf.menu.onCommand((cmd) => {
      if (!classicCommand(cmd)) void runCommand(cmd);
    });
    // Engine events (indicators, dialogs, finished) and shell events (recovery, compare, import).
    const offEngine = window.lf.engine.onEvent(onEngineEvent);
    // I21: the debug store sends pause, resume, step and setDebug through main's engine whitelist.
    useDebug.getState().setSink((req) => void window.lf.engine.send(req as RendererEngineRequest));
    const offShell = window.lf.shell.onEvent(onShellEvent);
    // A reloaded renderer picks up the docs main already has open.
    void window.lf.doc.list().then((docs) => docs.forEach((d) => m.applyEvent({ t: 'opened', ...d })));
    void useCatalog.getState().load();
    // Fix wave (C1): main's close and quit prompts include a Class or Type editor sheet with unsaved edits.
    let sheetDirty = false;
    window.lf.sheets.setDirty(false);
    const offSheets = useShellUi.subscribe((s) => {
      const dirty = Object.keys(s.sheetEdits).length > 0;
      if (dirty !== sheetDirty) window.lf.sheets.setDirty((sheetDirty = dirty));
    });
    return () => {
      offSheets();
      offDoc();
      offMenu();
      offEngine();
      offShell();
      useDebug.getState().setSink(null);
    };
  }, []);
  useCompileOnEdit();
}

function Surface({ docId }: { docId: string }): JSX.Element {
  const mode = useMirror((s) => s.viewMode[docId] ?? 'diagram');
  return (
    <div className={`lf-surface mode-${mode}`}>
      {mode !== 'diagram' ? <div className="lf-surface-pane"><ErrorBoundary name="panel"><PanelSurface docId={docId} /></ErrorBoundary></div> : null}
      {mode !== 'panel' ? <div className="lf-surface-pane"><ErrorBoundary name="diagram"><DiagramEditor key={docId} docId={docId} /></ErrorBoundary></div> : null}
    </div>
  );
}

export function App(): JSX.Element {
  useShellWiring();
  const active = useMirror((s) => s.activeDoc);
  const docks = useMirror((s) => s.docks);
  const classic = useClassic((s) => s.layout === 'classic');
  useWindowTitle(classic);
  const bottomMin = useBottomCollapsed();
  const sizes = docks.bottom ? (bottomMin ? ' bottom-min' : '') : ' bottom-hidden';
  return (
    <div className={`lf-app ${docks.left ? '' : 'no-left'}${sizes}`}>
      <header className="lf-titlebar">
        <Tabs />
        <AccountBar />
      </header>
      {docks.left ? <ErrorBoundary name="sidebar"><Sidebar /></ErrorBoundary> : null}
      <main className={`lf-center ${docks.bottom ? (bottomMin ? 'bottom-min' : '') : 'no-bottom'}`}>
        {active ? <RunBar docId={active} /> : <div className="lf-runbar empty" />}
        <div className="lf-canvas">
          {active ? (classic ? <ClassicHome /> : <Surface key={active} docId={active} />) : <Welcome />}
          <ErrorBoundary name="inspector"><Inspector /></ErrorBoundary>
          <FindSlot />
          <Toasts />
        </div>
        {docks.bottom ? <ErrorBoundary name="bottom"><BottomDock /></ErrorBoundary> : null}
      </main>
      {/* Quick Add, palettes, run dialogs, recovery, data log viewer, Compare and Git (I1, I6, I8). */}
      <ErrorBoundary name="overlays"><Overlays /></ErrorBoundary>
      {/* Shell integration 2: Instruments, Analyzer, Tests, Packs, typedefs, help. */}
      <ErrorBoundary name="windows"><ShellWindows /></ErrorBoundary>
      <ErrorBoundary name="help"><HelpSurfaces /></ErrorBoundary>
      <ClassicHost />
      <ErrorBoundary name="update"><UpdateNotice /></ErrorBoundary>
    </div>
  );
}

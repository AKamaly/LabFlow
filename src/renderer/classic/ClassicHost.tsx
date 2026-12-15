// Runs in the main window. It loads the Layout setting, opens each program's panel and diagram windows in
// the Classic layout (window.open, so they share this renderer's stores), renders ClassicWindow into them, tracks
// which one has focus, and closes them with the program or when the layout goes back to LabFlow.
// Hook point: src/renderer/App.tsx mounts <ClassicHost /> and shows <ClassicHome /> in Classic.
import { StrictMode, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { classicFrameName, type Surface } from '../../shared/classic';
import { useMirror } from '../store/mirror';
import { ClassicWindow } from './ClassicWindow';
import { prepareChildWindow } from './child';
import { installCrossRealmResizeObserver } from './realm';
import { useClassic } from './store';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { registerRealm, unregisterRealm } from '../shell/realms';
import { openProgramWindows, SURFACES, windowsPlan } from './windows';
import './classic-tokens.css';
import './classic.css';
import { t } from '../i18n';

interface Mounted { win: Window; root: Root; dispose(): void }

const shown = new Map<string, Partial<Record<Surface, Mounted>>>();

function unmount(docId: string, surface: Surface): void {
  const m = shown.get(docId)?.[surface];
  if (!m) return;
  const rest = { ...shown.get(docId) };
  delete rest[surface];
  if (Object.keys(rest).length) shown.set(docId, rest);
  else shown.delete(docId);
  m.dispose();
  unregisterRealm(classicFrameName(docId, surface));
  try {
    m.root.unmount();
  } catch {
    // the window is already gone
  }
  if (useClassic.getState().focused?.docId === docId) useClassic.getState().setFocused(null);
}

function openWindow(docId: string, frameName: string, surface: Surface): Window | null {
  const cur = shown.get(docId)?.[surface];
  if (cur && !cur.win.closed) return cur.win;
  if (cur) unmount(docId, surface);
  installCrossRealmResizeObserver(window);
  const win = window.open('', frameName);
  if (!win) {
    useMirror.getState().toast(t('classicHost.labflowCouldNotOpenThe', { surface }), 'bad');
    return null;
  }
  const { root: el, dispose } = prepareChildWindow(win, surface);
  const root = createRoot(el);
  // I16: one error boundary per window, so an exception shows a message and Reload instead of a blank window.
  root.render(<StrictMode><ErrorBoundary name={`classic-${surface}`}><ClassicWindow docId={docId} surface={surface} win={win} /></ErrorBoundary></StrictMode>);
  registerRealm(frameName, win);
  win.addEventListener('focus', () => {
    useClassic.getState().setFocused({ docId, surface });
    useMirror.getState().setActive(docId);
  });
  win.addEventListener('pagehide', () => unmount(docId, surface));
  shown.set(docId, { ...shown.get(docId), [surface]: { win, root, dispose } });
  return win;
}

/** Unmounts a program's windows here, then has main destroy them. */
function closeProgramWindows(docId: string): void {
  for (const s of SURFACES) unmount(docId, s);
  void window.lf.classic?.window({ t: 'close', docId });
}

function reconcile(classic: boolean, tabs: string[]): void {
  const plan = windowsPlan(classic, tabs, [...shown.keys()]);
  for (const id of plan.close) closeProgramWindows(id);
  for (const id of plan.open) openProgramWindows(id, (name, surface) => openWindow(id, name, surface));
}

export function ClassicHost(): null {
  const layout = useClassic((s) => s.layout);
  const tabs = useMirror((s) => s.tabs);

  useEffect(() => {
    const api = window.lf.classic;
    if (!api) return;
    void api.getLayout().then((l) => useClassic.getState().setLayoutLocal(l));
    const off = api.onEvent((e) => {
      if (e.t === 'layout') useClassic.getState().setLayoutLocal(e.layout);
      if (e.t === 'closeProgram') {
        void window.lf.doc.close(e.docId).then((r) => {
          if (!r.ok) useMirror.getState().toast(r.error, 'bad');
        });
      }
      if (e.t === 'open') {
        const w = openWindow(e.docId, classicFrameName(e.docId, e.surface), e.surface);
        w?.focus();
      }
    });
    const onFocus = () => useClassic.getState().setFocused(null);
    const onKey = (e: KeyboardEvent) => {
      if (useClassic.getState().layout === 'classic' && e.code === 'Space' && e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        useMirror.getState().ui.openQuickAdd();
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('keydown', onKey);
    // Windows the user closed from outside (or main destroyed) leave their roots behind: sweep them.
    const sweep = setInterval(() => {
      for (const [docId, pair] of shown) for (const s of SURFACES) if (pair[s]?.win.closed) unmount(docId, s);
    }, 1000);
    return () => {
      off();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('keydown', onKey);
      clearInterval(sweep);
    };
  }, []);

  useEffect(() => reconcile(layout === 'classic', tabs), [layout, tabs]);

  return null;
}

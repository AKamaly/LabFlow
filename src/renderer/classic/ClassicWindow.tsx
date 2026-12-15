// What a Classic window shows: the run toolbar, the panel or the diagram, a status strip, and the
// palettes, Tools palette, tip strips and Quick Add that open inside it. It renders into a window opened with
// window.open, so it gets that window and document as props instead of using the globals.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Surface } from '../../shared/classic';
import { classicFrameName } from '../../shared/classic';
import { DiagramEditor, type PaneMenuAt } from '../diagram/DiagramEditor';
import { WireStyleContext } from '../diagram/wire-style';
import { QuickAdd } from '../palette/QuickAdd';
import { programOf, useDebug } from '../run/debug-store';
import { wireLabel } from '../run/highlight';
import { useRun } from '../run/run-store';
import { PanelSurface } from '../shell/PanelSlot';
import { allEntries, pickEntry, pickHint } from '../shell/pick';
import { useCatalog } from '../store/catalog';
import { applyOps, useMirror } from '../store/mirror';
import { ClassicToolbar } from './ClassicToolbar';
import { ContextPalette } from './ContextPalette';
import { useClassic } from './store';
import { TipStrip } from './TipStrip';
import { effectiveTool, nextLedToken, splitFlowId, zoneOf, type Zone } from './tools';
import { ToolsPalette } from './ToolsPalette';
import { classicWireStyle } from './wires';
import { windowTitle } from './windows';
import { ShellPromptView } from '../shell/ShellPrompt';
import { RunDialogs } from '../shell/Overlays';
import { t as tr } from '../i18n';

export interface ClassicWindowProps {
  docId: string;
  surface: Surface;
  /** The Classic window this renders into. */
  win: Window;
}

export function ClassicWindow({ docId, surface, win }: ClassicWindowProps): JSX.Element {
  const name = classicFrameName(docId, surface);
  const doc = useMirror((s) => s.docs[docId]);
  const dirty = useMirror((s) => !!s.dirty[docId]);
  const project = useMirror((s) => s.project);
  const toasts = useMirror((s) => s.toasts);
  const focused = useClassic((s) => s.focused?.docId === docId && s.focused.surface === surface);
  const palette = useClassic((s) => s.palettes[name]);
  const tools = useClassic((s) => s.tools[name]);
  const auto = useClassic((s) => s.autoTool);
  const fixed = useClassic((s) => s.tool);
  const quickAdd = useClassic((s) => s.quickAdd === name);
  const retain = useClassic((s) => s.retain);
  const idle = useRun((s) => (s.byDoc[docId]?.engine ?? 'idle') === 'idle');
  const catalogVersion = useCatalog((s) => s.version);
  const [zone, setZone] = useState<Zone>('none');
  const [size, setSize] = useState({ width: win.innerWidth, height: win.innerHeight });
  const scroll = useRef<{ el: HTMLElement; x: number; y: number; left: number; top: number } | null>(null);
  const tool = effectiveTool(auto, fixed, zone);
  const programName = doc?.name || tr('probes.untitled');

  // The window title follows the program name and its unsaved state.
  useEffect(() => {
    win.document.title = windowTitle(programName, surface, dirty);
  }, [win, programName, surface, dirty]);

  useEffect(() => {
    const onResize = () => setSize({ width: win.innerWidth, height: win.innerHeight });
    win.addEventListener('resize', onResize);
    return () => win.removeEventListener('resize', onResize);
  }, [win]);

  // Keys in this window: Ctrl+Space opens Quick Add, Escape closes an unpinned palette. Delete is the diagram
  // editor's own: it acts only when focus is inside its canvas (I1).
  useEffect(() => {
    const d = win.document;
    const onKey = (e: KeyboardEvent) => {
      const c = useClassic.getState();
      if (e.code === 'Space' && e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        useMirror.getState().setActive(docId);
        c.setQuickAdd(name);
        return;
      }
      if (e.key === 'Escape') {
        if (c.palettes[name] && !c.palettes[name].pinned) c.closePalette(name);
        if (c.quickAdd === name) c.setQuickAdd(null);
        return;
      }
    };
    const onMove = (e: MouseEvent) => {
      const z = zoneOf(e.target as Element | null);
      setZone((prev) => (prev === z ? prev : z));
    };
    d.addEventListener('keydown', onKey);
    d.addEventListener('mousemove', onMove);
    return () => {
      d.removeEventListener('keydown', onKey);
      d.removeEventListener('mousemove', onMove);
    };
  }, [win, docId, surface, name]);

  const openPaletteAt = (at: { clientX: number; clientY: number; frame: string; x: number; y: number }) => {
    useMirror.getState().setActive(docId);
    useClassic.getState().openPalette(name, { ...at, pinned: false });
  };

  const onPaneMenu = (at: PaneMenuAt) => openPaletteAt(at);

  const onContextMenuCapture = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (e.shiftKey) {
      // Shift+right-click: the Tools palette at the cursor.
      e.preventDefault();
      e.stopPropagation();
      useClassic.getState().openTools(name, { x: e.clientX, y: e.clientY });
      return;
    }
    if (surface !== 'panel' || target.closest('.lf-item')) return;
    const canvas = win.document.querySelector('.lf-panel-canvas');
    if (!canvas || !target.closest('.lf-panel-scroll, .lf-panel-canvas')) return;
    e.preventDefault();
    e.stopPropagation();
    const r = canvas.getBoundingClientRect();
    openPaletteAt({ clientX: e.clientX, clientY: e.clientY, frame: '', x: e.clientX - r.left, y: e.clientY - r.top });
  };

  // Fixed tools that act on a click: breakpoint (node), probe (wire), colour (LED on the panel).
  const onClickCapture = (e: React.MouseEvent) => {
    if (auto) return;
    const target = e.target as HTMLElement;
    const m = useMirror.getState();
    const cur = m.docs[docId];
    if (!cur) return;
    const program = programOf(docId);
    if (fixed === 'breakpoint' && surface === 'diagram') {
      const el = target.closest('.react-flow__node');
      const id = el?.getAttribute('data-id');
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      const { frame, id: nodeId } = splitFlowId(id);
      useDebug.getState().toggleBreakpoint(program, frame, nodeId);
    } else if (fixed === 'probe' && surface === 'diagram') {
      const el = target.closest('.react-flow__edge');
      const id = el?.getAttribute('data-id');
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      const { frame, id: wireId } = splitFlowId(id);
      const catalog = useCatalog.getState().catalog;
      useDebug.getState().toggleProbe(program, frame, wireId, wireLabel(cur, frame, wireId, (k) => catalog.get(k)?.title));
    } else if (fixed === 'colour' && surface === 'panel') {
      const id = target.closest('.lf-item')?.getAttribute('data-id');
      const item = cur.panel.items.find((i) => i.id === id);
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      if (item.kind !== 'led') {
        m.toast(tr('classicWindow.theColourToolChangesLed'));
        return;
      }
      void applyOps(docId, [{ op: 'updatePanelItem', id: item.id, patch: { props: { ...item.props, onToken: nextLedToken(item.props['onToken']) } } }], 'Change LED colour');
    }
  };

  // The Scroll tool on the panel: drag moves the panel's scroll position.
  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (auto || fixed !== 'scroll' || surface !== 'panel') return;
    const el = (e.target as HTMLElement).closest('.lf-panel-scroll') as HTMLElement | null;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    scroll.current = { el, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = scroll.current;
    if (!s) return;
    s.el.scrollLeft = s.left - (e.clientX - s.x);
    s.el.scrollTop = s.top - (e.clientY - s.y);
  };

  const entries = useMemo(() => (quickAdd ? allEntries(docId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quickAdd, docId, catalogVersion, project]);

  const projectLabel = project ? project.doc.name : tr('classicWindow.noProject');
  return (
    <div
      className={`lf-cw lf-cw-${surface} tool-${tool} ${auto ? 'auto' : 'fixed'} ${retain || !idle ? 'retain' : ''}`}
      data-testid={`classic-${surface}`}
    >
      <ClassicToolbar docId={docId} surface={surface} win={name} />
      <div
        className="lf-cw-canvas" onContextMenuCapture={onContextMenuCapture} onClickCapture={onClickCapture}
        onPointerDownCapture={onPointerDownCapture} onPointerMove={onPointerMove} onPointerUp={() => { scroll.current = null; }}
      >
        {surface === 'panel' ? (
          <PanelSurface docId={docId} />
        ) : (
          <WireStyleContext.Provider value={classicWireStyle}>
            <DiagramEditor docId={docId} onPaneMenu={onPaneMenu} />
          </WireStyleContext.Provider>
        )}
      </div>
      <footer className="lf-cw-foot">
        <span className="lf-cw-where" title={projectLabel}>{projectLabel} / {programName}</span>
      </footer>
      {palette ? <ContextPalette key={`${palette.clientX},${palette.clientY}`} docId={docId} surface={surface} win={name} state={palette} bounds={size} /> : null}
      {tools ? <ToolsPalette win={name} at={tools} current={tool} /> : null}
      <TipStrip doc={win.document} />
      {quickAdd ? (
        <div className="lf-cw-quickadd">
          <QuickAdd
            entries={entries}
            hint={pickHint(docId)}
            onClose={() => useClassic.getState().setQuickAdd(null)}
            onPick={(entry) => {
              useMirror.getState().setActive(docId);
              useClassic.getState().setQuickAdd(null);
              void pickEntry(entry);
            }}
          />
        </div>
      ) : null}
      {/* Fix wave: questions and run dialogs show in the window the user is in (I13, I15). */}
      <ShellPromptView where={name} />
      <RunDialogs docId={docId} surface={surface} />
      {focused && toasts.length ? (
        <div className="lf-cw-toasts" role="status">
          {toasts.map((t) => <div key={t.id} className={`lf-cw-toast ${t.tone}`}>{t.text}</div>)}
        </div>
      ) : null}
    </div>
  );
}

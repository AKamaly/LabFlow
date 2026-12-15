import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { ControlKind, EditOp, PanelItem, PanelResize, ProgramDoc } from '../../shared/model/types';
import { parseCompositeEntryId, parseControlEntryId } from '../palette/catalog';
import { ENTRY_MIME } from '../palette/dnd';
import type { ControlDoc } from './composite/control-file';
import { rendererFor } from './controls';
import { GRID } from './defaults';
import {
  addCompositeItemOp, addPanelItemOp, alignBoxes, distributeBoxes, makeCurrentValuesDefaultOps, moveOps, snap, type AlignMode,
} from './ops';
import { effectiveItem, runAttrs, uiEventFor, type RunProps, type UiEventOut } from './run-panel';
import {
  containerAt, deleteOp, drawOrder, hiddenByPages, isContainer, placedProps, readingOrder, regroupOps, resizeLayout, withDescendants, zOrderOps,
} from './layout';
import { choicesOf, pageIndex } from './controls/lists';
import type { UiEventRegistration } from '../../engine/contracts';
import './panel.css';
import { t } from '../i18n';
import { panelKeyBelongsToField } from '../shell/realms';
import { ProjectText } from '../i18n/ProjectText';

export { ENTRY_MIME };

export interface PanelEditorProps {
  doc: ProgramDoc;
  /** Every edit goes out as ops. The editor never changes `doc` itself. */
  onApply(ops: EditOp[], label: string): void;
  /** Engine values by panel item id. Indicators show them. Pass it while a program runs. */
  runValues?: Record<string, unknown>;
  /** True while a program runs: controls become interactive and editing locks. Defaults to `runValues !== undefined`. */
  running?: boolean;
  /** Bump on each engine update so a chart appends equal consecutive numbers. */
  runTick?: number;
  runStartMs?: number;
  runId?: string | number;
  readOnly?: boolean;
  /** A control changed during a run. The shell forwards this to the engine as `setControl`. */
  onSetControl?(itemId: string, value: unknown): void;
  resources?: string[];
  onBrowse?(mode: 'open' | 'save' | 'folder'): Promise<string | undefined>;
  /** Composite controls: finds the .lfcontrol at a project path. The shell reads and parses the file. */
  loadControl?(path: string): ControlDoc | undefined;
  /**
   * Shell integration: controls take input outside a run too, so values can be set before Run. Move an item by
   * its label or border; a press inside a live control operates it. Default false.
   */
  interactiveControls?: boolean;
  /** Item selection, for the Inspector. Optional: the editor keeps its own when not given. */
  selectedIds?: string[];
  onSelect?(ids: string[]): void;
  /** Property overrides from the engine's panelProp events (fold them with applyPanelProp). */
  runProps?: RunProps;
  /** Per chart item, a counter bumped by clearChart actions (applyPanelAction). */
  chartClears?: Record<string, number>;
  /** The item a focus action asked for; bump `seq` to focus it again. */
  focusItem?: { itemId: string; seq: number };
  /** The panel events running event structures handle (`started.registered`). */
  registered?: UiEventRegistration[];
  /** A registered panel event happened. The shell forwards it to the engine as `uiEvent`. */
  onUiEvent?(e: UiEventOut): void;
  /**
   * I9: the control values to show, kept by the shell (the run store) so they survive a remount and are exactly what
   * the next run sends. Without it the editor keeps its own. Changes go out through onSetControl; the editor's own
   * adjustments (a latch springing back, values equal to a new default) go through onControlValues.
   */
  controlValues?: Record<string, unknown>;
  onControlValues?(update: (cur: Record<string, unknown>) => Record<string, unknown>): void;
  /** I7: per item, a counter bumped on every engine write to that item (charts append once per write). */
  runTicks?: Record<string, number>;
  /** Minor 19: a problem to tell the user (the shell toasts it in the window the user is in). Default: an alert. */
  onProblem?(text: string): void;
  /** A chart or graph changed a property in its view (cursors). The shell forwards it to a running program. */
  onItemProp?(itemId: string, prop: string, value: unknown): void;
}

export interface PanelEditorHandle {
  /** Place a new control or indicator at the next free spot on the panel. `variant`: a palette variant of the kind. */
  addItem(kind: ControlKind, role: 'control' | 'indicator', at?: { x: number; y: number }, variant?: string): void;
  /** Send one updatePanelItem op per control whose current value differs from its default. */
  makeCurrentValuesDefault(): void;
  deleteSelected(): void;
  /** Place a composite control (a .lfcontrol from the project) at the next free spot. */
  addComposite(path: string, role: 'control' | 'indicator', at?: { x: number; y: number }): void;
}

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const MIN = 16;

type Gesture =
  | { t: 'move'; startX: number; startY: number; dx: number; dy: number }
  | { t: 'resize'; id: string; handle: Handle; startX: number; startY: number; box: Box; cx?: number; cy?: number }
  | { t: 'marquee'; x0: number; y0: number; x1: number; y1: number; additive: boolean }
  | null;
interface Box { x: number; y: number; w: number; h: number }

export const PanelEditor = forwardRef<PanelEditorHandle, PanelEditorProps>(function PanelEditor(props, ref) {
  const { doc, onApply, runValues, runTick, runStartMs, runId, readOnly = false, onSetControl, resources, onBrowse, loadControl } = props;
  const running = props.running ?? runValues !== undefined;
  const editable = !readOnly && !running;
  const live = (p: PanelItem) => p.role === 'control' && !readOnly && (running || !!props.interactiveControls);
  const canvas = useRef<HTMLDivElement>(null);

  const [ownSel, setOwnSel] = useState<string[]>([]);
  const selection = props.selectedIds ?? ownSel;
  const select = useCallback((ids: string[]) => {
    setOwnSel(ids);
    props.onSelect?.(ids);
  }, [props]);

  const [gesture, setGesture] = useState<Gesture>(null);
  // Tab controls: the page shown while editing when it is not the value (an indicator, or a locked panel).
  const [viewPage, setViewPage] = useState<Record<string, number>>({});
  // The room the panel has, for the window-resize modes during a run.
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const problem = (text: string) => (props.onProblem ? props.onProblem(text) : window.alert(text));
  const [ownValues, setOwnValues] = useState<Record<string, unknown>>({});
  const shared = props.controlValues !== undefined;
  const controlValues = props.controlValues ?? ownValues;
  const onControlValues = props.onControlValues;
  const setControlValues = useCallback((update: (cur: Record<string, unknown>) => Record<string, unknown>) => {
    if (shared) onControlValues?.(update);
    else setOwnValues(update);
  }, [shared, onControlValues]);

  // Drop control values that now equal the stored default (after Make Current Values Default).
  useEffect(() => {
    setControlValues((cur) => {
      const next: Record<string, unknown> = {};
      for (const p of doc.panel.items) {
        if (p.role === 'control' && p.id in cur && JSON.stringify(cur[p.id]) !== JSON.stringify(p.value)) next[p.id] = cur[p.id];
      }
      return Object.keys(next).length === Object.keys(cur).length ? cur : next;
    });
    select(selection.filter((id) => doc.panel.items.some((p) => p.id === id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.panel.items]);

  const items = doc.panel.items;
  const byId = useMemo(() => new Map(items.map((p) => [p.id, p])), [items]);
  const selected = selection.map((id) => byId.get(id)).filter((p): p is PanelItem => p !== undefined);

  const valueOf = (p: PanelItem): unknown => {
    if (p.role === 'indicator') return runValues && p.id in runValues ? runValues[p.id] : p.value;
    return p.id in controlValues ? controlValues[p.id] : p.value;
  };
  // The page a tab control shows: its value, or while editing, the page picked to look at.
  const shownPage = (tab: PanelItem): number => {
    const pages = choicesOf(running ? effectiveItem(tab, props.runProps?.[tab.id]) : tab).length;
    if (!running && viewPage[tab.id] !== undefined) return pageIndex(viewPage[tab.id], pages);
    return pageIndex(valueOf(tab), pages);
  };
  const hidden = hiddenByPages(items, shownPage);

  // A value the engine wrote to a control (panel.write) shows on the panel, like a user change.
  const engineSeen = useRef<Record<string, unknown>>({});
  useEffect(() => {
    if (shared) return;   // the run store takes engine writes itself (run-store.ts, indicator events)
    if (!runValues) {
      engineSeen.current = {};
      return;
    }
    const next: Record<string, unknown> = {};
    for (const p of items) {
      if (p.role !== 'control' || !(p.id in runValues) || engineSeen.current[p.id] === runValues[p.id]) continue;
      next[p.id] = runValues[p.id];
      engineSeen.current[p.id] = runValues[p.id];
    }
    if (Object.keys(next).length) setControlValues((c) => ({ ...c, ...next }));
  }, [runValues, items, shared, setControlValues]);

  // Panel events for running event structures.
  const sendUi = (out: UiEventOut | null) => {
    if (out && running) props.onUiEvent?.(out);
  };
  const keyOf = (e: React.KeyboardEvent) => e.key;
  const onRunKey = (e: React.KeyboardEvent) => {
    const id = (e.target as HTMLElement).closest?.('[data-id]')?.getAttribute('data-id');
    const p = id ? byId.get(id) : undefined;
    if (p) sendUi(uiEventFor(props.registered, p, 'keyDown', { key: keyOf(e) }));
    sendUi(uiEventFor(props.registered, 'panel', 'keyDown', { key: keyOf(e) }));
  };

  // A focus action from the engine.
  useEffect(() => {
    if (!props.focusItem) return;
    const el = canvas.current?.querySelector(`[data-id="${CSS.escape(props.focusItem.itemId)}"]`);
    const target = el?.querySelector<HTMLElement>('input, textarea, select, button, [tabindex]') ?? (el as HTMLElement | null);
    target?.focus();
  }, [props.focusItem]);

  const setControl = (p: PanelItem, v: unknown) => {
    if (isContainer(p)) setViewPage(({ [p.id]: _gone, ...rest }) => rest);
    sendUi(uiEventFor(props.registered, p, 'valueChange', { old: valueOf(p), new: v }));
    if (!shared) setControlValues((c) => ({ ...c, [p.id]: v }));
    onSetControl?.(p.id, v);
    // A latch resets after the program reads it, so the face springs back on its own.
    if (p.kind === 'button' && p.props['mechanical'] !== 'switch' && v === true) {
      window.setTimeout(() => setControlValues((c) => ({ ...c, [p.id]: false })), 160);
    }
  };

  const point = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };

  const applyOps = (ops: EditOp[], label: string) => {
    if (ops.length) onApply(ops, label);
  };

  /** A new item dropped on a tab control's page goes on that page. */
  const onPage = (op: EditOp): EditOp => {
    if (op.op !== 'addPanelItem') return op;
    const props = placedProps(op.item, containerAt(items, op.item, shownPage));
    return props ? { ...op, item: { ...op.item, props } } : op;
  };

  const addComposite = (path: string, role: 'control' | 'indicator', at: { x: number; y: number }) => {
    const ctl = loadControl?.(path);
    if (!ctl) {
      problem(t('panelEditor.labflowCannotReadTheControl', { path }));
      return;
    }
    applyOps([onPage(addCompositeItemOp(doc, ctl, path, role, at))], `Add ${ctl.name}`);
  };

  /** Moves the items with everything on their pages, then puts each moved item on the page it now sits over. */
  const moveAndRegroupOps = (moved: PanelItem[], dx: number, dy: number): EditOp[] => {
    const travelling = withDescendants(items, moved.map((p) => p.id));
    const moves = moveOps(items.filter((p) => travelling.has(p.id)), dx, dy);
    const after = items.map((p) => (travelling.has(p.id) ? { ...p, x: Math.max(0, snap(p.x + dx)), y: Math.max(0, snap(p.y + dy)) } : p));
    return [...moves, ...(moves.length ? regroupOps(after, moved.map((p) => p.id), shownPage) : [])];
  };
  const deleteItems = (ids: string[]) => applyOps([deleteOp(items, ids)], 'Delete panel items');

  useImperativeHandle(ref, () => ({
    addItem(kind, role, at, variant) {
      const pos = at ?? { x: GRID * 4, y: nextFreeY(items) };
      applyOps([onPage(addPanelItemOp(doc, kind, role, pos, undefined, variant))], `Add ${kind}`);
    },
    makeCurrentValuesDefault() {
      applyOps(makeCurrentValuesDefaultOps(doc, controlValues), 'Make current values default');
    },
    addComposite(path, role, at) {
      addComposite(path, role, at ?? { x: GRID * 4, y: nextFreeY(items) });
    },
    deleteSelected() {
      if (selection.length) deleteItems(selection);
    },
  }));

  // ---- pointer gestures -------------------------------------------------------------------------------
  const onItemDown = (e: React.PointerEvent, p: PanelItem) => {
    if (running && e.button === 0) sendUi(uiEventFor(props.registered, p, 'mouseDown'));
    if (!editable || e.button !== 0 || editing === p.id) return;
    const target = e.target as HTMLElement;
    // A press on a tab caption shows that page; a press inside a live control operates it (typing a value).
    // A tab control's page area is not a control: pressing it moves the tab control.
    if (target.closest('.lf-tab-head') || (live(p) && !isContainer(p) && target.closest('.lf-item-body'))) {
      e.stopPropagation();
      select([p.id]);
      return;
    }
    e.stopPropagation();
    canvas.current?.focus({ preventScroll: true });
    let next = selection;
    if (e.shiftKey) next = selection.includes(p.id) ? selection.filter((i) => i !== p.id) : [...selection, p.id];
    else if (!selection.includes(p.id)) next = [p.id];
    select(next);
    if (!next.includes(p.id)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = point(e);
    setGesture({ t: 'move', startX: pt.x, startY: pt.y, dx: 0, dy: 0 });
  };

  const onHandleDown = (e: React.PointerEvent, p: PanelItem, handle: Handle) => {
    if (!editable || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = point(e);
    setGesture({ t: 'resize', id: p.id, handle, startX: pt.x, startY: pt.y, box: { x: p.x, y: p.y, w: p.w, h: p.h } });
  };

  const onCanvasDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // A press on a live control (a Stop button during a run) leaves focus to that control. Focusing the canvas
    // here used to scroll the panel under the pointer, so the release landed on the canvas and the click was lost.
    const onLive = !editable && !!(e.target as HTMLElement).closest?.('.lf-item-body');
    if (!onLive) canvas.current?.focus({ preventScroll: true });
    if (!editable) return;
    const pt = point(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!e.shiftKey) select([]);
    setGesture({ t: 'marquee', x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y, additive: e.shiftKey });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!gesture) return;
    const pt = point(e);
    if (gesture.t === 'move') setGesture({ ...gesture, dx: snap(pt.x - gesture.startX), dy: snap(pt.y - gesture.startY) });
    else if (gesture.t === 'marquee') setGesture({ ...gesture, x1: pt.x, y1: pt.y });
    else setGesture({ ...gesture, cx: pt.x, cy: pt.y });
  };

  const resizedBox = (g: Extract<NonNullable<Gesture>, { t: 'resize' }>, cur: { x: number; y: number }): Box => {
    const dx = snap(cur.x - g.startX), dy = snap(cur.y - g.startY);
    let { x, y, w, h } = g.box;
    if (g.handle.includes('e')) w = Math.max(MIN, g.box.w + dx);
    if (g.handle.includes('s')) h = Math.max(MIN, g.box.h + dy);
    if (g.handle.includes('w')) { w = Math.max(MIN, g.box.w - dx); x = g.box.x + g.box.w - w; }
    if (g.handle.includes('n')) { h = Math.max(MIN, g.box.h - dy); y = g.box.y + g.box.h - h; }
    return { x: Math.max(0, x), y: Math.max(0, y), w, h };
  };

  const onUp = (e: React.PointerEvent) => {
    const g = gesture;
    setGesture(null);
    if (!g) return;
    if (g.t === 'move') {
      applyOps(moveAndRegroupOps(selected, g.dx, g.dy), selected.length > 1 ? 'Move panel items' : `Move ${selected[0]?.label ?? 'item'}`);
    } else if (g.t === 'resize') {
      const p = byId.get(g.id);
      const b = resizedBox(g, point(e));
      if (p && (b.x !== p.x || b.y !== p.y || b.w !== p.w || b.h !== p.h)) {
        const after = items.map((x) => (x.id === p.id ? { ...x, ...b } : x));
        applyOps([{ op: 'updatePanelItem', id: p.id, patch: b }, ...(isContainer(p) ? [] : regroupOps(after, [p.id], shownPage))], `Resize ${p.label}`);
      }
    } else {
      const x0 = Math.min(g.x0, g.x1), x1 = Math.max(g.x0, g.x1), y0 = Math.min(g.y0, g.y1), y1 = Math.max(g.y0, g.y1);
      if (x1 - x0 < 3 && y1 - y0 < 3) return;
      const hit = items.filter((p) => !hidden.has(p.id) && p.x < x1 && p.x + p.w > x0 && p.y < y1 && p.y + p.h > y0).map((p) => p.id);
      select(g.additive ? [...new Set([...selection, ...hit])] : hit);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (running) onRunKey(e);
    if (!editable || editing) return;
    if (panelKeyBelongsToField(e.target)) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selection.length) {
      e.preventDefault();
      deleteItems(selection);
    } else if (e.key === 'a' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      select(items.filter((p) => !hidden.has(p.id)).map((p) => p.id));
    } else if (e.key.startsWith('Arrow') && selected.length) {
      e.preventDefault();
      const d = e.key === 'ArrowLeft' ? [-GRID, 0] : e.key === 'ArrowRight' ? [GRID, 0] : e.key === 'ArrowUp' ? [0, -GRID] : [0, GRID];
      applyOps(moveAndRegroupOps(selected, d[0], d[1]), 'Nudge panel items');
    } else if (e.key === 'Escape') {
      select([]);
    } else if (e.key === 'F2' && selected.length === 1) {
      // F2 edits the selected item's label, as a double-click does.
      e.preventDefault();
      labelByKey.current = selected[0].id;
      setEditing(selected[0].id);
    }
  };
  // After a keyboard label edit, focus goes back to the item, so Tab and the arrows carry on from there.
  const labelByKey = useRef<string | null>(null);
  const refocusItem = (id: string) => {
    if (labelByKey.current !== id) return;
    labelByKey.current = null;
    const el = canvas.current?.querySelector<HTMLElement>(`.lf-item[data-id="${CSS.escape(id)}"]`);
    (el ?? canvas.current)?.focus({ preventScroll: true });
  };

  const onDrop = (e: React.DragEvent) => {
    const entry = e.dataTransfer.getData(ENTRY_MIME);
    const comp = entry ? parseCompositeEntryId(entry) : null;
    if (comp && editable) {
      e.preventDefault();
      addComposite(comp.path, comp.role, point(e));
      return;
    }
    const parsed = entry ? parseControlEntryId(entry) : null;
    if (!parsed || !editable) return;
    e.preventDefault();
    const pt = point(e);
    try {
      applyOps([onPage(addPanelItemOp(doc, parsed.kind, parsed.role, pt, undefined, parsed.variant))], `Add ${parsed.kind}`);
    } catch (err) {
      problem(err instanceof Error ? err.message : String(err));
    }
  };

  // ---- layout toolbar ---------------------------------------------------------------------------------
  const align = (mode: AlignMode) => applyOps(alignBoxes(selected, mode).map(toMove), `Align ${mode}`);
  const distribute = (axis: 'horizontal' | 'vertical') => applyOps(distributeBoxes(selected, axis).map(toMove), `Distribute ${axis}`);

  const moving = gesture?.t === 'move' ? withDescendants(items, selection) : null;
  const preview = (p: PanelItem): Box => {
    if (gesture?.t === 'move' && moving?.has(p.id)) {
      return { x: Math.max(0, p.x + gesture.dx), y: Math.max(0, p.y + gesture.dy), w: p.w, h: p.h };
    }
    if (gesture?.t === 'resize' && gesture.id === p.id) {
      const g = gesture;
      return g.cx === undefined ? { x: p.x, y: p.y, w: p.w, h: p.h } : resizedBox(g, { x: g.cx, y: g.cy ?? 0 });
    }
    return { x: p.x, y: p.y, w: p.w, h: p.h };
  };

  const marquee = gesture?.t === 'marquee' ? gesture : null;
  const drawRank = new Map(drawOrder(items).map((p, i) => [p.id, i + 1]));
  const many = selected.length >= 2;

  // Window resize during a run: the panel fills the room it has and lays its items out by the panel's mode.
  const resizeMode: PanelResize = doc.panel.resize ?? 'none';
  const fits = running && resizeMode !== 'none';
  useEffect(() => {
    const el = scroller.current;
    if (!fits || !el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      // 2: the canvas border.
      setRoom({ w: Math.max(MIN_ROOM.w, Math.floor(el.clientWidth - padX - 2)), h: Math.max(MIN_ROOM.h, Math.floor(el.clientHeight - padY - 2)) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fits]);
  const canvasSize = fits && room ? room : { w: doc.panel.width, h: doc.panel.height };
  const laidOut = fits && room ? resizeLayout(items, { w: doc.panel.width, h: doc.panel.height }, room, resizeMode) : null;
  const layer = (ids: string[], where: 'front' | 'back') => applyOps(zOrderOps(items, ids, where), where === 'front' ? 'Bring to front' : 'Send to back');

  return (
    <div className="lf-panel-editor" data-mode={running ? 'run' : readOnly ? 'readonly' : 'edit'}>
      {editable ? (
        <div className="lf-panel-toolbar" role="toolbar" aria-label={t('panelEditor.panelLayout')}>
          <button type="button" disabled={!many} onClick={() => align('left')}>{t('panelEditor.alignLeft')}</button>
          <button type="button" disabled={!many} onClick={() => align('top')}>{t('panelEditor.alignTop')}</button>
          <button type="button" disabled={!many} onClick={() => align('center')}>{t('panelEditor.alignCentre')}</button>
          <span className="lf-sep" />
          <button type="button" disabled={selected.length < 3} onClick={() => distribute('horizontal')}>{t('panelEditor.distributeAcross')}</button>
          <button type="button" disabled={selected.length < 3} onClick={() => distribute('vertical')}>{t('panelEditor.distributeDown')}</button>
          <span className="lf-sep" />
          <button type="button" disabled={!selected.length} onClick={() => layer(selection, 'front')}>{t('panelEditor.bringToFront')}</button>
          <button type="button" disabled={!selected.length} onClick={() => layer(selection, 'back')}>{t('panelEditor.sendToBack')}</button>
          <span className="lf-sep" />
          <button type="button" onClick={() => applyOps(makeCurrentValuesDefaultOps(doc, controlValues), 'Make current values default')}>
            {t('panelEditor.makeCurrentValuesDefault')}
          </button>
          <span className="lf-sep" />
          <label className="lf-panel-resize">
            {t('panelEditor.onWindowResize')}
            <select
              aria-label={t('panelEditor.onWindowResize')} value={resizeMode}
              onChange={(e) => applyOps([{ op: 'setMeta', panelResize: e.target.value as PanelResize }], 'Panel resize')}
            >
              <option value="none">{t('panelEditor.resizeNone')}</option>
              <option value="anchor">{t('panelEditor.resizeAnchor')}</option>
              <option value="scale">{t('panelEditor.resizeScale')}</option>
            </select>
          </label>
        </div>
      ) : null}
      <div className="lf-panel-scroll" dir="ltr" ref={scroller} data-fit={fits || undefined}>{/* The canvas and its scrolling stay left to right */}
        <div
          ref={canvas} dir="ltr" className="lf-panel-canvas" tabIndex={0} data-testid="panel-canvas"
          style={{ width: canvasSize.w, height: canvasSize.h }}
          onPointerDown={onCanvasDown} onPointerMove={onMove} onPointerUp={onUp} onKeyDown={onKeyDown}
          onDragOver={(e) => editable && e.dataTransfer.types.includes(ENTRY_MIME) && e.preventDefault()} onDrop={onDrop}
        >
          {readingOrder(items).map((saved) => {
            const p = running ? effectiveItem(saved, props.runProps?.[saved.id]) : saved;
            const Render = rendererFor(p.kind);
            const box = laidOut?.get(p.id) ?? preview(p);
            const isSel = selection.includes(p.id);
            const off = hidden.has(p.id);
            // The DOM follows reading order (Tab), and z-index keeps the drawing order.
            const z = drawRank.get(p.id) ?? 0;
            const itemName = p.kind === 'label' ? t('a11y.panelDecoration', { label: p.label })
              : t(p.role === 'control' ? 'a11y.panelControl' : 'a11y.panelIndicator', { label: p.label });
            return (
              <div
                key={p.id} className="lf-item" data-selected={isSel} data-kind={p.kind} data-id={p.id}
                data-shape={p.kind === 'label' ? String(p.props['shape'] ?? 'text') : undefined}
                data-editing={editable} data-off-page={off || undefined} aria-hidden={off || undefined}
                style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: z }}
                tabIndex={editable && !off ? 0 : undefined} role={editable ? 'group' : undefined}
                aria-label={editable ? itemName : undefined}
                onFocus={(e) => {
                  // Tab onto an item selects it (a click selects in onItemDown, and keeps Shift+click picks).
                  if (!editable || e.target !== e.currentTarget || selection.includes(p.id) || !e.currentTarget.matches(':focus-visible')) return;
                  select([p.id]);
                }}
                {...(running ? runAttrs(props.runProps?.[p.id]) : {})}
                title={running && typeof p.props['tooltip'] === 'string' && p.props['tooltip'] ? String(p.props['tooltip']) : undefined}
                onPointerDown={(e) => onItemDown(e, p)}
                onDoubleClick={() => editable && setEditing(p.id)}
              >
                {(p.showLabel && p.kind !== 'label') || editing === p.id ? (
                  <div className="lf-item-label">
                    {editing === p.id ? (
                      <LabelEditor
                        initial={p.label}
                        onDone={(text) => {
                          setEditing(null);
                          refocusItem(p.id);
                          if (text !== null && text.trim() && text !== p.label) {
                            applyOps([{ op: 'updatePanelItem', id: p.id, patch: { label: text.trim() } }], 'Rename');
                          }
                        }}
                      />
                    ) : <ProjectText text={p.label} />}
                  </div>
                ) : null}
                <div className="lf-item-body" style={{ pointerEvents: editable && !live(p) ? 'none' : undefined }}>
                  <Render
                    item={{ ...p, w: box.w, h: box.h }} value={isContainer(p) ? shownPage(saved) : valueOf(p)}
                    onView={editable ? (page) => setViewPage((v) => ({ ...v, [p.id]: page })) : undefined}
                    interactive={live(p) && !(running && props.runProps?.[p.id]?.disabled)}
                    onChange={(v) => setControl(p, v)} resources={resources} onBrowse={onBrowse} loadControl={loadControl}
                    tick={props.runTicks ? props.runTicks[p.id] ?? 0 : runTick} runStartMs={runStartMs}
                    runId={props.chartClears?.[p.id] ? `${runId ?? ''}:${props.chartClears[p.id]}` : runId}
                    onProp={running && props.onItemProp ? (prop, v) => props.onItemProp?.(p.id, prop, v) : undefined}
                  />
                </div>
                {editable && isSel && selected.length === 1
                  ? HANDLES.map((h) => (
                    <span key={h} className={`lf-handle lf-handle-${h}`} data-handle={h} onPointerDown={(e) => onHandleDown(e, p, h)} />
                  ))
                  : null}
              </div>
            );
          })}
          {marquee ? (
            <div className="lf-marquee" style={{ zIndex: items.length + 2,
              left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1),
              width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0),
            }} />
          ) : null}
          {items.length === 0 ? <div className="lf-panel-empty">{t('panelEditor.dragAControlHereOr')}</div> : null}
        </div>
      </div>
    </div>
  );
});

/** The smallest room the panel lays itself out in when it follows its window. */
const MIN_ROOM = { w: 160, h: 120 };

function toMove(m: { id: string; x: number; y: number }): EditOp {
  return { op: 'updatePanelItem', id: m.id, patch: { x: m.x, y: m.y } };
}

function nextFreeY(items: PanelItem[]): number {
  return snap(items.reduce((y, p) => Math.max(y, p.y + p.h + GRID), GRID * 3));
}

function LabelEditor({ initial, onDone }: { initial: string; onDone(text: string | null): void }): JSX.Element {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(initial);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref} className="lf-label-edit" value={text} aria-label={t('common.label')}
      onChange={(e) => setText(e.target.value)} onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => finish(text)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(text);
        if (e.key === 'Escape') finish(null);
      }}
    />
  );
}

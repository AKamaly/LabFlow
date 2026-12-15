// The panel during a run, pure helpers for PanelEditor and the shell:
// - property changes from the engine (`panelProp` events) kept as per-item overrides and applied to items;
// - panel actions from the engine (focus, clearChart);
// - which panel events to send to the engine (`uiEvent`), from the `started` event's registration list.
// The shell (App.tsx, run-store.ts, main/run-host.ts) wires these helpers: it keeps `registered` from the engine's
// `started` event, forwards each UiEventOut as a `uiEvent` request, folds `panelProp` events into PanelEditor
// `runProps`, applies `panelAction` events (clearChart, focus, exportImage), and sends panelClose instead of
// aborting when the main window closes during a run that handles it.
import type { PanelAction, PropName, Tone, UiEventRegistration, UiEventType } from '../../engine/contracts';
import { applyChartProp, isChartPropName } from '../../shared/charts';
import type { PanelItem } from '../../shared/model/types';

export interface PanelPropOverrides {
  visible?: boolean; disabled?: boolean; label?: string; tooltip?: string; tone?: Tone;
  min?: number; max?: number; format?: string; items?: string[] | string[][]; history?: number; headers?: string[];
  /** Chart and graph properties a program set (xMin, yAuto, plotNames, cursors...), in set order. */
  chart?: Record<string, unknown>;
}
export type RunProps = Record<string, PanelPropOverrides>;

/** The item id a `panelProp` event uses for the program itself (prog.prop). */
export const PROGRAM_ITEM = 'panel';

/** Folds one `panelProp` event into the overrides. `value` travels as an indicator update, so it is ignored here. */
export function applyPanelProp(state: RunProps, e: { itemId: string; prop: string; value: unknown }): RunProps {
  if (e.itemId === PROGRAM_ITEM || e.prop === 'value') return state;
  if (isChartPropName(e.prop)) {
    const cur = state[e.itemId]?.chart ?? {};
    const { [e.prop]: _old, ...rest } = cur;   // re-insert so the latest set applies last
    return { ...state, [e.itemId]: { ...state[e.itemId], chart: { ...rest, [e.prop]: e.value } } };
  }
  const prop = e.prop as Exclude<PropName, 'value'>;
  return { ...state, [e.itemId]: { ...state[e.itemId], [prop]: e.value } };
}

/** The item as the panel should draw it with the run's overrides. */
export function effectiveItem(item: PanelItem, o: PanelPropOverrides | undefined): PanelItem {
  if (!o) return item;
  const props = { ...item.props };
  for (const k of ['min', 'max', 'format', 'history', 'tooltip', 'tone'] as const) if (o[k] !== undefined) props[k] = o[k];
  if (o.headers) props['headers'] = [...o.headers];
  let type = item.type;
  if (o.items) {
    const items = o.items.map((x) => (Array.isArray(x) ? [...x] : x));
    if (type.k === 'enum') type = { k: 'enum', items: items.map(String) };
    // A tab control or enum keeps its captions in props.items too, so both stay in step.
    props['items'] = items;
  }
  let out = props;
  for (const [k, v] of Object.entries(o.chart ?? {})) if (isChartPropName(k)) out = applyChartProp(out, k, v);
  return { ...item, label: o.label ?? item.label, props: out, type };
}

/** Data attributes for the item box: hidden, disabled and the tone (drawn with tokens in panel.css). */
export function runAttrs(o: PanelPropOverrides | undefined): { 'data-hidden'?: 'true'; 'data-disabled'?: 'true'; 'data-tone'?: Tone } {
  if (!o) return {};
  return {
    ...(o.visible === false ? { 'data-hidden': 'true' as const } : {}),
    ...(o.disabled ? { 'data-disabled': 'true' as const } : {}),
    ...(o.tone && o.tone !== 'default' ? { 'data-tone': o.tone } : {}),
  };
}

/** A panel event for the engine, or null when no running event structure handles it. */
export interface UiEventOut { itemId: string; type: UiEventType; old?: unknown; new?: unknown; key?: string }

export function uiEventFor(registered: readonly UiEventRegistration[] | undefined, item: PanelItem | 'panel', type: UiEventType,
  data: { old?: unknown; new?: unknown; key?: string } = {}): UiEventOut | null {
  const itemId = item === 'panel' ? 'panel' : item.id;
  if (!registered?.some((r) => r.itemId === itemId && r.type === type)) return null;
  // A latch button fires once per press; its spring back is not an event.
  if (item !== 'panel' && type === 'valueChange' && item.kind === 'button' && item.props['mechanical'] !== 'switch' && data.new !== true) return null;
  return { itemId, type, ...data };
}

/** Per item: a counter that a clearChart action bumps; the panel folds it into the chart's run key. */
export function applyPanelAction(clears: Record<string, number>, e: { itemId: string; action: PanelAction }): Record<string, number> {
  return e.action === 'clearChart' ? { ...clears, [e.itemId]: (clears[e.itemId] ?? 0) + 1 } : clears;
}

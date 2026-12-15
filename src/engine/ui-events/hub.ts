// Panel events for the event structure, delivery side. The engine server makes one hub per run and hands
// it to the run as `ui.events`; the renderer's `uiEvent` requests go to `dispatch`. Each event structure instance
// attaches its queue (its EventRegistration) the first time it runs. The root program's structures are known
// from the start, so events that arrive before their structure first runs wait here and are not lost.
import type { ExecGraph, UiEvent, UiEventRegistration, UiEventType } from '../contracts';
import { execGraph, type ExecEventInfo, type ExecFrame, type ExecGraphInternal } from '../exec';
import type { QueuedEvent } from '../sync/run-sync';
import { eventKey, PANEL_SOURCE } from './spec';

/** The part of an event structure queue the hub needs. */
export interface EventSink { push(e: QueuedEvent): void }

export interface UiEventSource {
  /** Connects one event structure instance's queue. Safe to call on every execution. */
  attach(program: string, callPath: string, structKey: string, sink: EventSink, panel: ExecEventInfo['panel']): void;
  /** Delivers a panel event to every event structure that handles it. Returns how many took it. */
  dispatch(e: UiEvent): number;
}

interface Entry { program: string; callPath: string; frames: Map<string, number>; sink: EventSink | null; buffer: QueuedEvent[] }

/** The key of one event structure inside its program: its frame path plus its node id. */
export function structKeyOf(framePath: string, nodeId: string): string {
  return framePath ? `${framePath}/${nodeId}` : nodeId;
}

function eachEventStruct(frame: ExecFrame, fn: (structKey: string, ev: ExecEventInfo) => void): void {
  for (const n of frame.nodes) {
    if (!n.struct) continue;
    if (n.role === 'event' && n.struct.event) fn(structKeyOf(frame.path, n.id), n.struct.event);
    for (const f of n.struct.frames) eachEventStruct(f, fn);
  }
}

export function isLatch(item: { kind: string; props: Record<string, unknown> }): boolean {
  return (item.kind === 'button' || item.kind === 'toggle') && item.props['mechanical'] === 'latch';
}

export class UiEventHub implements UiEventSource {
  private entries = new Map<string, Entry>();
  private g: ExecGraphInternal;

  constructor(graph: ExecGraph) {
    this.g = execGraph(graph);
    const root = this.g.programs.get(this.g.root);
    if (root) {
      eachEventStruct(root.top, (key, ev) => {
        if (ev.panel.length) this.entry(root.path, '', key, ev.panel);
      });
    }
  }

  private entry(program: string, callPath: string, structKey: string, panel: ExecEventInfo['panel']): Entry {
    const k = `${program}\u0000${callPath}\u0000${structKey}`;
    let e = this.entries.get(k);
    if (!e) {
      e = { program, callPath, frames: new Map(panel.map((p) => [eventKey(p.source, p.type), p.frame])), sink: null, buffer: [] };
      this.entries.set(k, e);
    }
    return e;
  }

  attach(program: string, callPath: string, structKey: string, sink: EventSink, panel: ExecEventInfo['panel']): void {
    const e = this.entry(program, callPath, structKey, panel);
    if (e.sink === sink) return;
    e.sink = sink;
    for (const q of e.buffer.splice(0)) sink.push(q);
  }

  dispatch(ev: UiEvent): number {
    const prog = this.g.programs.get(ev.program);
    const item = prog?.items.get(ev.itemId);
    // A latch button fires once per press: its spring back to false is not an event.
    if (ev.type === 'valueChange' && item && isLatch(item) && ev.new !== true) return 0;
    const key = eventKey(ev.itemId, ev.type);
    const source = ev.itemId === PANEL_SOURCE ? PANEL_SOURCE : item?.label ?? ev.itemId;
    let n = 0;
    for (const e of this.entries.values()) {
      if (e.program !== ev.program || e.callPath !== ev.callPath) continue;
      const frame = e.frames.get(key);
      if (frame === undefined) continue;
      const q: QueuedEvent = { slot: -1, source, type: ev.type, data: undefined, frame, old: ev.old, new: ev.new, key: ev.key };
      if (e.sink) e.sink.push(q);
      else e.buffer.push(q);
      n++;
    }
    return n;
  }
}

/** The root panel's events some event structure handles, for the `started` event. */
export function registeredEvents(graph: ExecGraph): UiEventRegistration[] {
  const g = execGraph(graph);
  const root = g.programs.get(g.root);
  const out = new Map<string, UiEventRegistration>();
  if (root) {
    eachEventStruct(root.top, (_key, ev) => {
      for (const p of ev.panel) out.set(eventKey(p.source, p.type), { itemId: p.source, type: p.type as UiEventType });
    });
  }
  return [...out.values()];
}

/** True when closing the panel window must send a panelClose event instead of stopping the run. */
export function handlesPanelClose(registered: readonly UiEventRegistration[] | undefined): boolean {
  return !!registered?.some((r) => r.itemId === PANEL_SOURCE && r.type === 'panelClose');
}

// The panel host for one composite control. It runs the control's event handlers (its diagram) in the
// renderer, with no run engine, so a composite works while the panel is being edited.
// Events: init (once, on mount), valueChange (the value was written from outside, or a face child was
// edited), resize (the box changed), display (after any of the others, to refresh the face).
// A handler writes through `ctl.set` and `ctl.place`. Those writes never fire another event.
import { defaultValue } from '../../../shared/types/datatype';
import type { DiagramNode, Wire } from '../../../shared/model/types';
import { NodeRegistry, declaredPorts, parseConfig, type NodeContext, type NodeDef } from '../../../engine/registry';
import { registerCompare } from '../../../engine/nodes/compare';
import { registerLists } from '../../../engine/nodes/lists';
import { registerLogic } from '../../../engine/nodes/logic';
import { registerNumeric } from '../../../engine/nodes/numeric';
import { registerRecords } from '../../../engine/nodes/records';
import { registerText } from '../../../engine/nodes/text';
import { SELF_VALUE, type ControlDoc, type ControlEvent } from './control-file';

export interface Rect { x: number; y: number; w: number; h: number }

export interface HostState {
  /** The value the control reports. */
  value: unknown;
  /** Current value of each face child. */
  children: Record<string, unknown>;
  /** Current box of each face child (its design box until a handler moves it). */
  rects: Record<string, Rect>;
  size: { w: number; h: number };
  /** Handler problems, shown on the face. Cleared at the start of each event. */
  errors: string[];
}

let registry: NodeRegistry | null = null;
/** Pure nodes only: handlers cannot touch files, instruments or dialogs. */
export function handlerRegistry(): NodeRegistry {
  if (!registry) {
    registry = new NodeRegistry();
    for (const r of [registerNumeric, registerLogic, registerCompare, registerText, registerRecords, registerLists]) r(registry);
  }
  return registry;
}

const NO_CTX = {} as NodeContext;
const PRE_VALUE = Symbol('inactive');

type Effect =
  | { t: 'value'; v: unknown }
  | { t: 'child'; id: string; v: unknown }
  | { t: 'place'; id: string; patch: Partial<Rect> };

interface EventInfo { value: unknown; w: number; h: number; fromFace: boolean; source: string }

export class CompositeHost {
  state: HostState;
  /** Called when a handler sets the control's own value to something new. */
  onReport: ((value: unknown) => void) | null = null;
  private design: Record<string, Rect>;

  constructor(readonly doc: ControlDoc, opts: { size?: { w: number; h: number }; value?: unknown } = {}) {
    this.design = Object.fromEntries(doc.panel.items.map((p) => [p.id, { x: p.x, y: p.y, w: p.w, h: p.h }]));
    this.state = {
      value: opts.value !== undefined ? opts.value : defaultValue(doc.valueType),
      children: Object.fromEntries(doc.panel.items.map((p) => [p.id, structuredClone(p.value)])),
      rects: structuredClone(this.design),
      size: opts.size ?? { w: doc.panel.width, h: doc.panel.height },
      errors: [],
    };
  }

  /** Mount: init, then a first layout for the real box, then display. */
  init(): HostState {
    this.state.errors = [];
    this.fire('init');
    this.fire('resize');
    this.fire('display');
    return this.state;
  }

  /** The program (or the run engine) wrote the control's value. Not reported back. */
  setValue(value: unknown): HostState {
    this.state.errors = [];
    this.state.value = value;
    this.fire('valueChange');
    this.fire('display');
    return this.state;
  }

  /** The user edited a face child. */
  setChild(id: string, value: unknown): HostState {
    if (!(id in this.state.children)) throw new Error(`The face has no item "${id}".`);
    this.state.errors = [];
    this.state.children[id] = value;
    this.fire('valueChange', { fromFace: true, source: id });
    this.fire('display');
    return this.state;
  }

  resize(w: number, h: number): HostState {
    this.state.errors = [];
    this.state.size = { w, h };
    this.fire('resize');
    this.fire('display');
    return this.state;
  }

  // ---- running a handler ------------------------------------------------------------------------------
  private fire(event: ControlEvent, extra: Partial<EventInfo> = {}): void {
    const info: EventInfo = { value: this.state.value, w: this.state.size.w, h: this.state.size.h, fromFace: false, source: '', ...extra };
    const { effects, errors } = runHandlers(this.doc, event, info, this.state);
    this.state.errors.push(...errors);
    for (const e of effects) {
      if (e.t === 'child') this.state.children[e.id] = e.v;
      else if (e.t === 'place') this.state.rects[e.id] = { ...(this.state.rects[e.id] ?? this.design[e.id]), ...e.patch };
      else if (JSON.stringify(e.v) !== JSON.stringify(this.state.value)) {
        this.state.value = e.v;
        this.onReport?.(e.v);
      }
    }
  }
}

/** Evaluates the sink nodes (ctl.set, ctl.place) that hang off this event's `ctl.event` node. */
export function runHandlers(doc: ControlDoc, event: ControlEvent, info: EventInfo, state: HostState):
  { effects: Effect[]; errors: string[] } {
  const nodes = new Map(doc.diagram.nodes.map((n) => [n.id, n]));
  const feeding = new Map<string, Wire>();
  for (const w of doc.diagram.wires) feeding.set(`${w.to.node}:${w.to.port}`, w);
  const memo = new Map<string, Record<string, unknown> | typeof PRE_VALUE>();
  const visiting = new Set<string>();
  const errors: string[] = [];
  const reg = handlerRegistry();

  const label = (n: DiagramNode) => n.label ?? n.kind;

  const evalNode = (n: DiagramNode): Record<string, unknown> | typeof PRE_VALUE => {
    const hit = memo.get(n.id);
    if (hit !== undefined) return hit;
    if (visiting.has(n.id)) throw new Error(`${label(n)} is part of a loop. Handlers cannot loop.`);
    visiting.add(n.id);
    try {
      let out: Record<string, unknown> | typeof PRE_VALUE;
      if (n.kind === 'ctl.event') {
        out = n.config['event'] === event
          ? { value: info.value, w: info.w, h: info.h, fromFace: info.fromFace, source: info.source }
          : PRE_VALUE;
      } else if (n.kind === 'const') {
        out = { value: n.config['value'] };
      } else if (n.kind === 'ctl.get') {
        out = { value: state.children[String(n.config['item'])] };
      } else {
        const def = reg.get(n.kind);
        if (!def) throw new Error(`${label(n)}: handlers cannot use "${n.kind}".`);
        if (def.effects !== 'pure') throw new Error(`${label(n)}: handlers can only use nodes that have no side effects.`);
        out = evalDef(n, def);
      }
      memo.set(n.id, out);
      return out;
    } finally {
      visiting.delete(n.id);
    }
  };

  /** Inputs of a node by port id. PRE_VALUE means a wire comes from an event that did not fire. */
  const inputsOf = (n: DiagramNode, ports: { id: string; optional?: boolean; default?: unknown; label?: string }[]):
    Record<string, unknown> | typeof PRE_VALUE => {
    const ins: Record<string, unknown> = {};
    for (const p of ports) {
      const w = feeding.get(`${n.id}:${p.id}`);
      if (!w) {
        if (p.default !== undefined) ins[p.id] = p.default;
        else if (!p.optional) throw new Error(`${label(n)}: input ${p.label ?? p.id} needs a wire.`);
        continue;
      }
      const src = nodes.get(w.from.node);
      if (!src) throw new Error(`Wire ${w.id} points at a node that does not exist.`);
      const o = evalNode(src);
      if (o === PRE_VALUE) return PRE_VALUE;
      ins[p.id] = o[w.from.port];
    }
    return ins;
  };

  const evalDef = (n: DiagramNode, def: NodeDef<any>): Record<string, unknown> | typeof PRE_VALUE => {
    const cfg = parseConfig(def, n.config);
    if (!cfg.ok) throw new Error(cfg.error);
    const ports = declaredPorts(def, cfg.config).inputs;
    const ins = inputsOf(n, ports);
    if (ins === PRE_VALUE) return PRE_VALUE;
    const r = def.evaluate(ins, NO_CTX, cfg.config);
    if (r instanceof Promise) throw new Error(`${label(n)}: handlers cannot wait.`);
    return r;
  };

  const effects: Effect[] = [];
  for (const n of doc.diagram.nodes) {
    if (n.kind !== 'ctl.set' && n.kind !== 'ctl.place') continue;
    try {
      if (n.kind === 'ctl.set') {
        const ins = inputsOf(n, [{ id: 'value', label: 'value' }]);
        if (ins === PRE_VALUE) continue;
        const target = String(n.config['target']);
        effects.push(target === SELF_VALUE ? { t: 'value', v: ins['value'] } : { t: 'child', id: target, v: ins['value'] });
      } else {
        const ins = inputsOf(n, ['x', 'y', 'w', 'h'].map((id) => ({ id, label: id, optional: true })));
        if (ins === PRE_VALUE) continue;
        const patch: Partial<Rect> = {};
        for (const k of ['x', 'y', 'w', 'h'] as const) if (k in ins) patch[k] = Math.max(k === 'w' || k === 'h' ? 8 : 0, Number(ins[k]));
        effects.push({ t: 'place', id: String(n.config['item']), patch });
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { effects, errors };
}

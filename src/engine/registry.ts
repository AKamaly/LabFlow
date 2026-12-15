// The node catalog: NodeDef, the registry, and port type resolution.
import type { z } from 'zod';
import { arrayDepth, isNumericScalar, numericJoin, typeLabel, type DataType } from '../shared/types/datatype';
import type { Clock } from './clock';
import type { DiscoveredResource, PanelAction, ProgPropName, PropName } from './contracts';
import type { NodeBuilder } from './compile-ext';
import type { PanelItem, ProgramDoc } from '../shared/model/types';
import type { GlobalsDoc } from '../shared/model/globals';
import type { UiEventSource } from './ui-events/hub';

export type { Clock } from './clock';
export { FakeClock, realClock } from './clock';

export type PortType = DataType | { any: true } | { numeric: true } | { sameAs: string } | { arrayOf: PortType } | { elementOf: string; depth?: number }
  // Element type `el` at the list depth of input `shapeOf`. When that input is numeric, the depth is that of every
  // numeric input combined (as sameAs does). `keep` lists number kinds that stay as they are when the numeric
  // inputs join to one of them (num.div keeps i64 and c128 exact).
  | { shapeOf: string; el: DataType; keep?: DataType['k'][] }
  // The element type a queue, notifier or user event reference on input `payloadOf` carries.
  | { payloadOf: string };
export interface PortDef { id: string; label: string; type: PortType; optional?: boolean; default?: unknown }
export type Category = 'Math'|'Logic'|'Compare'|'Text'|'Lists'|'Records'|'Errors'|'Timing'|'Files'|'Dialogs'
  |'Instruments'|'Signals'|'Reports'|'Program'|'Structures';
export interface NodeContext { signal: AbortSignal; clock: Clock; sessions: SessionPoolLike; ui: UiBridge;
  log(text: string): void; runId: string; programDir: string; runStartMs: number;
  /**
   * Memory for this node instance on this call path, kept for the whole run. The scheduler gives each
   * (program, callPath, node) its own object, so parallel subprogram calls never share it. Stateful nodes
   * (ctl.*, dsp filters in continuous mode) keep their memory here.
   */
  state: Record<string, unknown>;
  /** The run's random source, numbers in [0, 1). One generator per run, seeded by RunOptions.seed (else the run id). */
  random(): number;
  /** The calling program's panel (panel.read/write/prop/action, prog.prop). Set by the scheduler per call. */
  panel?: PanelAccess;
  /**
   * The run's own abort signal. Inside an async job `signal` is the job's (it also aborts when the job is stopped),
   * so anything owned by the whole run (sync objects, shared values, DAQ devices) hooks this one. Use runSignalOf.
   */
  runSignal?: AbortSignal }

/** The signal that aborts when the run ends (not when one async job is stopped). */
export function runSignalOf(ctx: { signal: AbortSignal; runSignal?: AbortSignal }): AbortSignal {
  return ctx.runSignal ?? ctx.signal;
}

/** One call's view of its program's panel. Subprogram calls see their own private panel. */
export interface PanelAccess {
  readonly program: string;
  readonly callPath: string;
  read(itemId: string): unknown;
  write(itemId: string, value: unknown): void;
  getProp(itemId: string, prop: PropName): unknown;
  setProp(itemId: string, prop: PropName, value: unknown): void;
  action(itemId: string, action: PanelAction, args?: { path?: string }): Promise<void>;
  getProgProp(name: ProgPropName): unknown;
  setProgProp(name: ProgPropName, value: unknown): void;
}

/** What inferConfig can see of the program being compiled. */
export interface CompileEnv {
  program: string;
  dir: string;
  doc: ProgramDoc;
  items: ReadonlyMap<string, PanelItem>;
  /** A shared values file by absolute path. Undefined when the run did not supply it. */
  globals(absPath: string): GlobalsDoc | undefined;
}
export interface NodeDef<C = Record<string, unknown>> {
  kind: string; title: string; category: Category; aliases: string[]; glyph: string;   // glyph: 1-3 chars or an icon name
  inputs: PortDef[] | ((config: C) => PortDef[]);
  outputs: PortDef[] | ((config: C) => PortDef[]);
  config?: z.ZodType<C>;
  effects: 'pure' | 'io' | 'ui' | 'instrument';
  doc: string;                                   // one paragraph, our own words
  /**
   * Optional: fills config from the types wired into the node, before the config is parsed. The compiler
   * calls it for every compile (rec.unbundle takes its field types from the wired record this way).
   * `inTypes` has an entry per wired input; it is undefined when that wire's source is broken.
   */
  inferConfig?(config: Record<string, unknown>, inTypes: Record<string, DataType | undefined>, env?: CompileEnv):
    { config: Record<string, unknown> } | { error: string; input?: string };
  evaluate(inputs: Record<string, unknown>, ctx: NodeContext, config: C): Record<string, unknown> | Promise<Record<string, unknown>>;
  /**
   * Optional: the node compiles itself through compile-ext.ts instead of the generic port resolution
   * (class nodes, whose ports come from .lfclass files). `inputs`/`outputs` above stay the catalog view.
   */
  compileNode?: NodeBuilder;
}
export interface ResolvedPort { id: string; label: string; type: DataType; optional: boolean; default?: unknown }
export interface UiBridge { dialog(kind: 'message' | 'confirm' | 'prompt' | 'file', text: string, options: Record<string, unknown>): Promise<unknown>;
  printToPdf(html: string, absPath: string): Promise<void>;
  /** Camera access, answered by the renderer (getUserMedia). Absent when the host has no camera support. */
  camera?(req: CameraRequest): Promise<CameraReply>;
  /** Panel events for event structures. Absent: event structures see user events and timeouts only. */
  events?: UiEventSource;
  /** Panel actions the window must do (focus, clearChart, exportImage). Absent: exportImage fails, others do nothing. */
  panelAction?(req: { program: string; callPath: string; itemId: string; action: PanelAction; path?: string }): Promise<void> }
export type CameraRequest = { op: 'list' } | { op: 'grab'; deviceId: string };
export type CameraReply = { devices: { id: string; label: string }[] } | { frame: { w: number; h: number; rgba: Uint8Array } };
export interface SessionPoolLike { open(resourceOrAlias: string, opts?: Record<string, unknown>): Promise<string>;
  query(id: string, cmd: string, signal: AbortSignal): Promise<string>; write(id: string, cmd: string, signal: AbortSignal): Promise<void>;
  read(id: string, signal: AbortSignal): Promise<string>; close(id: string): Promise<void>; closeAll(): Promise<void>;
  info(id: string): { resource: string; simulated: boolean; idn?: string };
  /** Device clear (USBTMC, VXI-11, HiSLIP) or a flush of unread input (socket, serial). */
  clear(id: string, signal?: AbortSignal): Promise<void>;
  /** Lists instruments on USB, serial and mDNS, plus the simulators. */
  discover(): Promise<DiscoveredResource[]>;
  /** Binary I/O (SessionPool has all three; a pool without them refuses the binary nodes). Bytes go out as they are. */
  writeBytes?(id: string, bytes: Uint8Array | readonly number[], signal: AbortSignal): Promise<void>;
  /** Exactly `count` bytes. */
  readBytes?(id: string, count: number, signal: AbortSignal): Promise<Uint8Array>;
  /** The data bytes of one IEEE 488.2 block (#<n><length><data> or #0<data>). */
  readBlock?(id: string, signal: AbortSignal): Promise<Uint8Array> }   // SessionPool implements this

/** Display order of categories in palettes and the node reference. */
export const CATEGORIES: Category[] = ['Math', 'Logic', 'Compare', 'Text', 'Lists', 'Records', 'Errors', 'Timing', 'Files',
  'Dialogs', 'Instruments', 'Signals', 'Reports', 'Program', 'Structures'];

export class NodeRegistry {
  private defs = new Map<string, NodeDef<any>>();
  private packIds = new Map<string, string>();   // kind -> pack id; absent means 'core'

  /** `pack` is the id of the node pack the def comes from. Built-in nodes are pack 'core'. */
  register(def: NodeDef<any>, pack = 'core'): void {
    if (this.defs.has(def.kind)) throw new Error(`Node kind "${def.kind}" is already registered.`);
    this.defs.set(def.kind, def);
    if (pack !== 'core') this.packIds.set(def.kind, pack);
  }

  /** The pack a registered kind comes from ('core' for built-ins), or undefined for an unknown kind. */
  packOf(kind: string): string | undefined {
    return this.defs.has(kind) ? this.packIds.get(kind) ?? 'core' : undefined;
  }

  /** Removes a kind. Used when a pack is disabled or reloaded. Returns false for an unknown kind. */
  unregister(kind: string): boolean {
    this.packIds.delete(kind);
    return this.defs.delete(kind);
  }

  get(kind: string): NodeDef<any> | undefined {
    return this.defs.get(kind);
  }

  list(): NodeDef<any>[] {
    return [...this.defs.values()];
  }
}

export function isDataType(t: PortType): t is DataType {
  return 'k' in t;
}

/** Validates config with the node's schema (applying defaults). */
export function parseConfig(def: NodeDef<any>, config: unknown): { ok: true; config: any } | { ok: false; error: string } {
  if (!def.config) return { ok: true, config: config ?? {} };
  const r = def.config.safeParse(config ?? {});
  if (r.success) return { ok: true, config: r.data };
  const issue = r.error.issues[0];
  const where = issue.path.length ? `${issue.path.map(String).join('.')}: ` : '';
  return { ok: false, error: `${def.kind}: bad config: ${where}${issue.message}` };
}

/** The declared ports for a config (no type resolution). */
export function declaredPorts(def: NodeDef<any>, config: unknown): { inputs: PortDef[]; outputs: PortDef[] } {
  return {
    inputs: typeof def.inputs === 'function' ? def.inputs(config) : def.inputs,
    outputs: typeof def.outputs === 'function' ? def.outputs(config) : def.outputs,
  };
}

/** The data type a literal default value implies. */
export function typeOfValue(v: unknown): DataType {
  if (typeof v === 'number') return { k: 'f64' };
  if (typeof v === 'boolean') return { k: 'bool' };
  if (typeof v === 'string') return { k: 'string' };
  if (Array.isArray(v)) return { k: 'array', of: v.length ? typeOfValue(v[0]) : { k: 'f64' } };
  if (v && typeof v === 'object' && 'status' in v && 'code' in v && 'source' in v) return { k: 'error' };
  if (v && typeof v === 'object' && (v as { data?: unknown }).data instanceof Uint8Array && 'w' in v && 'h' in v && 'channels' in v) return { k: 'image' };
  return { k: 'void' };
}

class ResolveError extends Error {}

function numericElement(t: DataType): { depth: number; el: DataType } | null {
  let depth = 0;
  let cur = t;
  while (cur.k === 'array') {
    depth++;
    cur = cur.of;
  }
  return isNumericScalar(cur) ? { depth, el: cur } : null;
}

function wrap(el: DataType, depth: number): DataType {
  let t = el;
  for (let i = 0; i < depth; i++) t = { k: 'array', of: t };
  return t;
}

/**
 * Resolves generic port types against the wired input types.
 * - numeric accepts f64, i32, u32 or lists of them at any depth.
 * - An output `sameAs` a numeric input broadcasts over every numeric input: a scalar with a list gives
 *   a list; the element is f64 if any input is f64, else the common integer kind.
 * - An unwired `any` input takes its default's type, or is an error when required.
 */
export function resolvePorts(def: NodeDef<any>, config: unknown, inTypes: Record<string, DataType>):
  { inputs: ResolvedPort[]; outputs: ResolvedPort[] } | { error: string } {
  const parsed = parseConfig(def, config);
  if (!parsed.ok) return { error: parsed.error };
  const { inputs, outputs } = declaredPorts(def, parsed.config);
  const byId = new Map(inputs.map((p) => [p.id, p]));
  const resolved = new Map<string, DataType>();
  const visiting = new Set<string>();
  const fail = (msg: string): never => {
    throw new ResolveError(`${def.kind}: ${msg}`);
  };

  const numericInputs = inputs.filter((p) => !isDataType(p.type) && 'numeric' in p.type);

  const unwired = (p: PortDef, fallback: DataType | null): DataType => {
    if (p.default !== undefined) return typeOfValue(p.default);
    if (p.optional && fallback) return fallback;
    return fail(`input ${p.id} needs a wire`);
  };

  // Resolves a port type in the context of input `p` (whose wired type, if any, is `wired`).
  const resolveType = (t: PortType, p: PortDef, wired: DataType | undefined): DataType => {
    if (isDataType(t)) return t;
    if ('any' in t) return wired ?? unwired(p, { k: 'void' });
    if ('numeric' in t) {
      const w = wired ?? unwired(p, { k: 'f64' });
      if (!numericElement(w)) fail(`input ${p.id} needs a number, got ${typeLabel(w)}`);
      return w;
    }
    if ('sameAs' in t) return inputType(t.sameAs);
    if ('elementOf' in t) {
      const src = inputType(t.elementOf);
      let cur = src;
      for (let d = 0; d < (t.depth ?? 1); d++) {
        if (cur.k !== 'array') return fail(`input ${t.elementOf} needs a list${(t.depth ?? 1) > 1 ? ' of lists' : ''}, got ${typeLabel(src)}`);
        cur = cur.of;
      }
      return cur;
    }
    if ('shapeOf' in t) {
      const src = byId.get(t.shapeOf);
      if (!src) return fail(`refers to a missing input ${t.shapeOf}`);
      if (!isDataType(src.type) && 'numeric' in src.type) {
        const { depth, el } = broadcastShape();
        return wrap(t.keep?.includes(el.k) ? el : t.el, depth);
      }
      return wrap(t.el, arrayDepth(inputType(t.shapeOf)));
    }
    if ('payloadOf' in t) {
      const src = inputType(t.payloadOf);
      if (src.k === 'queue' || src.k === 'notifier' || src.k === 'userEvent') return src.of;
      return fail(`input ${t.payloadOf} needs a queue, notifier or user event, got ${typeLabel(src)}`);
    }
    if ('arrayOf' in t) {
      if (wired) {
        if (wired.k !== 'array') return fail(`input ${p.id} needs a list, got ${typeLabel(wired)}`);
        return { k: 'array', of: resolveType(t.arrayOf, p, wired.of) };
      }
      if (p.default !== undefined) return typeOfValue(p.default);
      if (!p.optional) return fail(`input ${p.id} needs a wire`);
      return { k: 'array', of: resolveType(t.arrayOf, { ...p, optional: true }, undefined) };
    }
    return fail('unknown port type');
  };

  const inputType = (id: string): DataType => {
    const hit = resolved.get(id);
    if (hit) return hit;
    const p = byId.get(id);
    if (!p) return fail(`refers to a missing input ${id}`);
    if (visiting.has(id)) return fail(`input ${id} refers to itself`);
    visiting.add(id);
    const t = resolveType(p.type, p, inTypes[id]);
    visiting.delete(id);
    resolved.set(id, t);
    return t;
  };

  const broadcastShape = (): { depth: number; el: DataType } => {
    let depth = 0;
    let depthFrom: string | null = null;
    let el: DataType | null = null;
    for (const p of numericInputs) {
      const t = inputType(p.id);
      const n = numericElement(t)!;
      if (n.depth > 0) {
        if (depthFrom !== null && depth !== n.depth) fail(`inputs ${depthFrom} and ${p.id} are lists of different depth`);
        depth = n.depth;
        depthFrom ??= p.id;
      }
      el = el ? numericJoin(el, n.el) : n.el;
    }
    return { depth, el: el ?? { k: 'f64' } };
  };
  const broadcastNumeric = (): DataType => {
    const { depth, el } = broadcastShape();
    return wrap(el, depth);
  };

  const outputType = (t: PortType, p: PortDef): DataType => {
    if (!isDataType(t) && 'sameAs' in t) {
      const src = byId.get(t.sameAs);
      if (src && !isDataType(src.type) && 'numeric' in src.type) return broadcastNumeric();
    }
    if (!isDataType(t) && 'arrayOf' in t) return { k: 'array', of: outputType(t.arrayOf, p) };
    if (!isDataType(t) && ('any' in t || 'numeric' in t)) return fail(`output ${p.id} has an open type`);
    return resolveType(t, p, undefined);
  };

  try {
    const ins: ResolvedPort[] = inputs.map((p) => port(p, inputType(p.id)));
    if (numericInputs.length > 1) broadcastNumeric();
    const outs: ResolvedPort[] = outputs.map((p) => port(p, outputType(p.type, p)));
    return { inputs: ins, outputs: outs };
  } catch (e) {
    if (e instanceof ResolveError) return { error: e.message };
    throw e;
  }
}

function port(p: PortDef, type: DataType): ResolvedPort {
  const r: ResolvedPort = { id: p.id, label: p.label, type, optional: p.optional ?? false };
  if (p.default !== undefined) r.default = p.default;
  return r;
}

/** A plain-words label for a declared (possibly generic) port type. */
export function portTypeLabel(t: PortType): string {
  if (isDataType(t)) return typeLabel(t);
  if ('any' in t) return 'anything';
  if ('numeric' in t) return 'number or list of numbers';
  if ('sameAs' in t) return `same as ${t.sameAs}`;
  if ('arrayOf' in t) return `list of ${portTypeLabel(t.arrayOf)}`;
  if ('shapeOf' in t) return `${typeLabel(t.el)} (list when ${t.shapeOf} is a list)`;
  if ('payloadOf' in t) return `element of ${t.payloadOf}`;
  return `element of ${t.elementOf}`;
}

/** Markdown for docs/node-reference.md: one section per category. */
export function renderNodeReference(reg: NodeRegistry): string {
  const lines: string[] = [
    '# LabFlow node reference',
    '',
    'Generated by `node scripts/node-reference.mjs` from the node catalog. Do not edit by hand.',
    '',
  ];
  const defs = reg.list();
  if (defs.length === 0) lines.push('No nodes are registered yet.', '');
  for (const cat of CATEGORIES) {
    const inCat = defs.filter((d) => d.category === cat).sort((a, b) => a.kind.localeCompare(b.kind));
    if (!inCat.length) continue;
    lines.push(`## ${cat}`, '');
    for (const d of inCat) {
      const parsed = parseConfig(d, {});
      const ports = parsed.ok ? declaredPorts(d, parsed.config) : { inputs: [], outputs: [] };
      lines.push(`### ${d.title} (\`${d.kind}\`)`, '');
      if (d.aliases.length) lines.push(`Also found as: ${d.aliases.join(', ')}.`, '');
      lines.push(d.doc, '');
      for (const [title, list] of [['Inputs', ports.inputs], ['Outputs', ports.outputs]] as const) {
        if (!list.length) continue;
        lines.push(`${title}:`, '');
        for (const p of list) {
          const extra: string[] = [];
          if (p.optional) extra.push('optional');
          if (p.default !== undefined) extra.push(`default ${JSON.stringify(p.default)}`);
          lines.push(`- ${p.label}: ${portTypeLabel(p.type)}${extra.length ? ` (${extra.join(', ')})` : ''}`);
        }
        lines.push('');
      }
    }
  }
  return lines.join('\n').replace(/\n+$/, '\n');
}

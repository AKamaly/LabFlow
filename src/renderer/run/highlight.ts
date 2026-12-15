// Debug view state for the renderer: Highlight Flow, breakpoints, probes, the paused location and the
// latest wire values. Pure functions only; run/debug-store.ts wraps them in a zustand store.
import type { EngineEvent } from '../../engine/contracts';
import { debugId, type DebugConfig } from '../../engine/debug/controller';
import { resolveFrame } from '../../shared/model/apply';
import type { DiagramNode, FramePath, ProgramDoc } from '../../shared/model/types';
import { STRUCTURE_TITLES } from '../diagram/create';
import { isStructure, splitFrame, type StructureKind } from '../diagram/model';
import { EXTRA_STRUCTURE_TITLES, isExtraStructure } from '../diagram/structure-extras';
import { t } from '../../shared/i18n';


export { debugId };

/** How long Highlight Flow holds each node. The travelling dot takes the same time along its wire. */
export const HIGHLIGHT_MS = 400;

export interface ProbeRow { id: string; n: number; program: string; frame: FramePath; wireId: string; label: string }
export interface WireSample { value: unknown; at: number; seq: number }
export interface PausedAt { program: string; path: string; nodeId: string }

export interface DebugView {
  highlight: boolean;
  /** Breakpoint ids, '<program>#<path>/<nodeId>'. */
  breakpoints: string[];
  probes: ProbeRow[];
  nextProbe: number;
  runId: string | null;
  engine: 'idle' | 'running' | 'paused';
  paused: PausedAt | null;
  /** I8: every run paused now, by run id. Two runs can be paused at once; each doc's buttons act on its own. */
  pausedRuns: Record<string, PausedAt>;
  /** Under Highlight Flow: nodes that have started and not finished, by debug id. The engine holds each node for
   *  HIGHLIGHT_MS before it finishes, so a node stays lit for that long. */
  running: Record<string, number>;
  /** Latest value per wire debug id. Kept after the run ends; cleared when the next run starts. */
  wires: Record<string, WireSample>;
  seq: number;
}

export function initialDebug(): DebugView {
  return { highlight: false, breakpoints: [], probes: [], nextProbe: 1, runId: null, engine: 'idle', paused: null, pausedRuns: {},
    running: {}, wires: {}, seq: 0 };
}

function omitRun(rec: Record<string, PausedAt>, runId: string): Record<string, PausedAt> {
  if (!(runId in rec)) return rec;
  const { [runId]: _gone, ...rest } = rec;
  return rest;
}

/**
 * Folds one engine event into the view. `now` is wall-clock ms, for the probe time column. Highlight and probe
 * values follow the run that started last; paused and finished are kept per run (I8), so a second run starting
 * does not hide where the first one is paused. `keepWires`: the next iteration of Run Continuously keeps the
 * probe values instead of blanking them.
 */
export function reduceDebug(s0: DebugView, e: EngineEvent, now: number, opts: { keepWires?: boolean } = {}): DebugView {
  if (!('runId' in e)) return s0;
  const s = s0.pausedRuns ? s0 : { ...s0, pausedRuns: {} };
  if (e.t === 'started') {
    const others = omitRun(s.pausedRuns, e.runId);
    const left = Object.values(others);
    return { ...s, runId: e.runId, engine: 'running', paused: left[left.length - 1] ?? null, pausedRuns: others, running: {},
      wires: opts.keepWires ? s.wires : {} };
  }
  if (e.t === 'paused') {
    const at = { program: e.program, path: e.path, nodeId: e.nodeId };
    return { ...s, ...(e.runId === s.runId ? { engine: 'paused' as const } : {}), paused: at, pausedRuns: { ...s.pausedRuns, [e.runId]: at } };
  }
  if (e.t === 'finished' && e.runId !== s.runId) {
    const pausedRuns = omitRun(s.pausedRuns, e.runId);
    const left = Object.values(pausedRuns);
    return { ...s, pausedRuns, paused: left[left.length - 1] ?? (s.engine === 'paused' ? s.paused : null) };
  }
  if (e.runId !== s.runId) return s;
  switch (e.t) {
    case 'node': {
      if (!s.highlight) return s;   // probes alone do not light nodes
      const id = debugId(e.program, e.path, e.nodeId);
      const running = { ...s.running };
      if (e.phase === 'start') running[id] = (running[id] ?? 0) + 1;
      else if ((running[id] ?? 0) <= 1) delete running[id];
      else running[id]--;
      return { ...s, running };
    }
    case 'wire': {
      const seq = s.seq + 1;
      return { ...s, seq, wires: { ...s.wires, [debugId(e.program, e.path, e.wireId)]: { value: e.value, at: now, seq } } };
    }
    case 'finished': {
      const pausedRuns = omitRun(s.pausedRuns, e.runId);
      const left = Object.values(pausedRuns);
      return { ...s, engine: 'idle', paused: left[left.length - 1] ?? null, pausedRuns, running: {} };
    }
    default:
      return s;
  }
}

/** After the renderer sends resume or step to a run (the run the view follows when none is given). */
export function markResumed(s: DebugView, runId: string | null = s.runId): DebugView {
  const pausedRuns = runId ? omitRun(s.pausedRuns ?? {}, runId) : s.pausedRuns ?? {};
  const left = Object.values(pausedRuns);
  const followed = runId === s.runId;
  if (!followed && pausedRuns === s.pausedRuns) return s;
  return { ...s, pausedRuns, engine: followed && s.engine === 'paused' ? 'running' : s.engine, paused: left[left.length - 1] ?? null };
}

export function toggleBreakpoint(s: DebugView, id: string): DebugView {
  return { ...s, breakpoints: s.breakpoints.includes(id) ? s.breakpoints.filter((b) => b !== id) : [...s.breakpoints, id] };
}

export function toggleProbe(s: DebugView, program: string, frame: FramePath, wireId: string, label: string): DebugView {
  const id = debugId(program, frame, wireId);
  if (s.probes.some((p) => p.id === id)) return removeProbe(s, id);
  return { ...s, probes: [...s.probes, { id, n: s.nextProbe, program, frame, wireId, label }], nextProbe: s.nextProbe + 1 };
}

export function removeProbe(s: DebugView, id: string): DebugView {
  return { ...s, probes: s.probes.filter((p) => p.id !== id) };
}

/** The settings the engine's DebugController takes (run request and setDebug). */
export function debugSettings(s: DebugView): DebugConfig {
  return { highlightMs: s.highlight ? HIGHLIGHT_MS : 0, breakpoints: s.breakpoints, probes: s.probes.map((p) => p.id) };
}

/**
 * The `debug` field for a run request. Undefined when nothing is on, so a plain run keeps the engine's fast path.
 * `startPaused` is for Step Into or Step Over pressed while the program is not running.
 */
export function runDebugField(s: DebugView, startPaused = false): DebugConfig | undefined {
  if (!startPaused && !s.highlight && !s.breakpoints.length && !s.probes.length) return undefined;
  return startPaused ? { ...debugSettings(s), startPaused: true } : debugSettings(s);
}

/** Classes for a node: breakpoint ring, running glow, paused marker. */
export function nodeDebugClass(s: DebugView, program: string, frame: FramePath, nodeId: string): string {
  const id = debugId(program, frame, nodeId);
  let c = '';
  if (s.breakpoints.includes(id)) c += ' dbg-break';
  if (s.running[id]) c += ' dbg-running';
  const at = (p: PausedAt | null | undefined) => !!p && p.program === program && p.path === frame && p.nodeId === nodeId;
  if (at(s.paused) || Object.values(s.pausedRuns ?? {}).some(at)) c += ' dbg-paused';
  return c.trim();
}

// ---- Display ------------------------------------------------------------------------------

function num(n: number): string {
  if (Number.isInteger(n)) return String(n);
  if (!Number.isFinite(n)) return String(n);
  return String(Number(n.toPrecision(6)));
}

/** A short, one-line rendering of any wire value for bubbles and the Probes dock. */
export function formatValue(v: unknown, max = 48): string {
  const cut = (t: string) => (t.length > max ? `${t.slice(0, max - 1)}…` : t);
  if (v === undefined) return '';
  if (v === null) return 'null';
  if (typeof v === 'number') return num(v);
  if (typeof v === 'bigint') return `${v}`;
  if (typeof v === 'boolean') return v ? t('constView.true') : t('constView.false');
  if (typeof v === 'string') return cut(JSON.stringify(v));
  if (Array.isArray(v)) {
    const head: string[] = [];
    let len = 2;
    for (const x of v) {
      const t = formatValue(x, 16);
      if (len + t.length > max - 8) break;
      head.push(t);
      len += t.length + 2;
    }
    return `[${v.length}] ${head.join(', ')}${head.length < v.length ? ', …' : ''}`.trim();
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o['status'] === 'boolean' && 'code' in o && 'source' in o) {
      return o['status'] ? cut(t('highlight.error', { code: String(o['code']), source: String(o['source']) })) : t('highlight.noError');
    }
    if (Array.isArray(o['y']) && 'dt' in o) return t('highlight.waveform', { count: (o['y'] as unknown[]).length });
    return cut(`{ ${Object.entries(o).map(([k, x]) => `${k}: ${formatValue(x, 12)}`).join(', ')} }`);
  }
  return cut(String(v));
}

/** Wall-clock time as HH:MM:SS.mmm. */
export function formatTime(at: number): string {
  const d = new Date(at);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** "Source → Destination" for a wire, from node labels, panel item labels and catalog titles. */
export function wireLabel(doc: ProgramDoc, frame: FramePath, wireId: string, titleOf: (kind: string) => string | undefined = () => undefined): string {
  let d;
  try {
    d = resolveFrame(doc.diagram, frame);
  } catch {
    return wireId;
  }
  const w = d.wires.find((x) => x.id === wireId);
  if (!w) return wireId;
  return `${endName(doc, frame, w.from.node, w.from.port, titleOf)} → ${endName(doc, frame, w.to.node, w.to.port, titleOf)}`;
}

function structureName(n: DiagramNode): string {
  if (n.label) return n.label;
  if (n.kind in STRUCTURE_TITLES) return STRUCTURE_TITLES[n.kind as StructureKind];
  if (isExtraStructure(n.kind)) return EXTRA_STRUCTURE_TITLES[n.kind];
  return n.kind;
}

/** What a user calls one end of a wire: a node's title or label, a panel item's label, or a structure's border part. */
function endName(doc: ProgramDoc, frame: FramePath, nodeId: string, port: string, titleOf: (kind: string) => string | undefined, depth = 0): string {
  let d;
  try {
    d = resolveFrame(doc.diagram, frame);
  } catch {
    return nodeId;
  }
  if (nodeId === '@in' || nodeId === '@out') {
    const sp = splitFrame(frame);
    let s: DiagramNode | undefined;
    try {
      s = sp ? resolveFrame(doc.diagram, sp.parent).nodes.find((x) => x.id === sp.node) : undefined;
    } catch {
      s = undefined;
    }
    if (!sp || !s) return t('highlight.border', { port });
    const structure = structureName(s);
    if (port.startsWith('tun:')) {
      // A tunnel in passes on what feeds it outside: name that.
      const feed = nodeId === '@in' && depth < 8
        ? resolveFrame(doc.diagram, sp.parent).wires.find((x) => x.to.node === sp.node && x.to.port === port) : undefined;
      return feed ? endName(doc, sp.parent, feed.from.node, feed.from.port, titleOf, depth + 1) : t('highlight.tunnelOf', { structure });
    }
    if (port.startsWith('sr:')) return t('highlight.shiftRegisterOf', { structure });
    if (port === 'i') return t('highlight.iterationOf', { structure });
    if (port === 'stop') return t('highlight.stopOf', { structure });
    return t('highlight.structurePort', { structure, port });
  }
  const n = d.nodes.find((x) => x.id === nodeId);
  if (!n) return nodeId;
  if (n.label) return n.label;
  if (n.kind === 'terminal') return doc.panel.items.find((i) => i.id === n.config['item'])?.label ?? nodeId;
  if (n.kind === 'const') return t('inspector.constant');
  if (isStructure(n.kind) || isExtraStructure(n.kind)) return structureName(n);
  return titleOf(n.kind) ?? n.kind;
}

/** Where a frame is, for people: the structures around it, outermost first ("While Loop / Case"). '' for the top. */
export function frameWhere(doc: ProgramDoc, frame: FramePath): string {
  const names: string[] = [];
  let cur = frame;
  for (let sp = splitFrame(cur); sp; sp = splitFrame(cur)) {
    let s: DiagramNode | undefined;
    try {
      s = resolveFrame(doc.diagram, sp.parent).nodes.find((x) => x.id === sp.node);
    } catch {
      s = undefined;
    }
    names.unshift(s ? structureName(s) : sp.node);
    cur = sp.parent;
  }
  return names.join(' / ');
}

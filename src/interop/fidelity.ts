// Fidelity checks (Tasks 65 and 67): translate a case, compile it with the real compiler, run it with recorded
// inputs, and compare the indicators with the recorded outputs. Integers and text must match exactly; fractional
// numbers within 1e-9 relative. Used by the translator tests and by the fidelity scoreboard (evals/interop/run.mjs).
//
// LabVIEW is a trademark of National Instruments.
import { compile } from '../engine/compile';
import { FakeClock, NodeRegistry, type SessionPoolLike, type UiBridge } from '../engine/registry';
import { registerAll } from '../engine/nodes/index';
import { listUntranslated } from '../engine/nodes/interop';
import { run, type RunEvent, type RunIO } from '../engine/scheduler';
import type { ProgramDoc } from '../shared/model/types';
import type { DecodedVi } from './decoded';
import type { FunctionMap } from './function-map';
import { connectorIds, programName, translateDecoded, type TranslateReport } from './translate';

/** One case: the main VI first, then the subVIs it calls. Inputs and outputs are keyed by panel label. */
export interface FidelityCase {
  name: string;
  vis: DecodedVi[];
  inputs?: Record<string, unknown>;
  /** Recorded outputs. Absent when the case is not run (it holds known unmapped functions). */
  expected?: Record<string, unknown>;
  /** Placeholders the case is expected to leave. */
  knownUnmapped?: string[];
}

export interface CaseResult {
  name: string;
  /** Mapped share of function and subVI uses, 0 to 1. */
  mapped: number;
  compileOk: boolean;
  /** Compile errors that are not known placeholders. */
  errors: string[];
  /** null when the case was not run. */
  outputsEqual: boolean | null;
  mismatches: string[];
  ms: number;
  reports: TranslateReport[];
  programs: Map<string, ProgramDoc>;
}

const REL = 1e-9;

/** Exact for integers and text, 1e-9 relative for fractional numbers, element by element for lists and records. */
export function valuesEqual(actual: unknown, expected: unknown): boolean {
  if (typeof expected === 'number' && typeof actual === 'number') {
    if (Number.isInteger(expected) && Number.isInteger(actual)) return actual === expected;
    if (Number.isNaN(expected)) return Number.isNaN(actual);
    if (!Number.isFinite(expected)) return actual === expected;
    return Math.abs(actual - expected) <= REL * Math.max(Math.abs(expected), Math.abs(actual));
  }
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => valuesEqual(actual[i], e));
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object') return false;
    const ek = Object.keys(expected);
    const ak = Object.keys(actual);
    return ek.length === ak.length && ek.every((k) => valuesEqual((actual as Record<string, unknown>)[k], (expected as Record<string, unknown>)[k]));
  }
  return Object.is(actual, expected);
}

let shared: NodeRegistry | undefined;
export function fullRegistry(): NodeRegistry {
  if (!shared) {
    shared = new NodeRegistry();
    registerAll(shared);
  }
  return shared;
}

const ROOT = '/fidelity';

/** Translates every VI of a case into programs at /fidelity/<name>.lfp, resolving subVIs among them. */
export function translateCase(c: FidelityCase, map: FunctionMap): { programs: Map<string, ProgramDoc>; reports: TranslateReport[]; root: string } {
  const files = new Map(c.vis.map((vi) => [programName(vi.name).toLowerCase(), `${programName(vi.name)}.lfp`]));
  const conns = new Map(c.vis.map((vi) => [`${programName(vi.name)}.lfp`, connectorIds(vi)]));
  const programs = new Map<string, ProgramDoc>();
  const reports: TranslateReport[] = [];
  for (const vi of c.vis) {
    const r = translateDecoded(vi, {
      map,
      resolveSubVi: (name) => files.get(programName(name).toLowerCase()) ?? null,
      connectorOf: (path) => conns.get(path),
    });
    programs.set(`${ROOT}/${programName(vi.name)}.lfp`, r.program);
    reports.push(r.report);
  }
  return { programs, reports, root: `${ROOT}/${programName(c.vis[0].name)}.lfp` };
}

function quietIO(controls: Record<string, unknown>): RunIO & { out: Map<string, unknown> } {
  const out = new Map<string, unknown>();
  const no = async (): Promise<never> => {
    throw new Error('No instruments in a fidelity run.');
  };
  const sessions: SessionPoolLike = { open: no, query: no, write: no, read: no, close: async () => {}, closeAll: async () => {}, clear: no, discover: async () => [],
    info: () => ({ resource: '', simulated: true }) };
  const ui: UiBridge = { dialog: async () => undefined, printToPdf: async () => { throw new Error('No printing in a fidelity run.'); } };
  return {
    out,
    readControl: (_p, _c, itemId) => controls[itemId],
    writeIndicator: (p, callPath, itemId, value) => {
      if (callPath === '') out.set(`${p}|${itemId}`, value);
    },
    emit: (_e: RunEvent) => {},
    ui,
    sessions,
  };
}

/** Translate, compile, run and compare one case. */
export async function runCase(c: FidelityCase, map: FunctionMap, reg: NodeRegistry = fullRegistry()): Promise<CaseResult> {
  const t0 = performance.now();
  const { programs, reports, root } = translateCase(c, map);
  let uses = 0;
  let hit = 0;
  for (const r of reports) {
    const miss = r.unmapped.filter((u) => u.name !== 'Event Structure').reduce((s, u) => s + u.count, 0);
    uses += r.mapped + miss;
    hit += r.mapped;
  }
  const result: CaseResult = { name: c.name, mapped: uses === 0 ? 1 : hit / uses, compileOk: false, errors: [], outputsEqual: null,
    mismatches: [], ms: 0, reports, programs };

  const known = new Set((c.knownUnmapped ?? []).map((n) => n.toLowerCase()));
  const placeholders = new Map<string, string>();
  for (const [path, doc] of programs) for (const u of listUntranslated(doc)) placeholders.set(`${path}#${u.nodeId}`, u.name);
  const compiled = compile(root, (p) => programs.get(p), reg);
  if (compiled.ok) {
    result.compileOk = true;
  } else {
    for (const e of compiled.errors) {
      const name = e.nodeId ? placeholders.get(`${e.program}#${e.nodeId}`) : undefined;
      if (name !== undefined && known.has(name.toLowerCase())) continue;
      result.errors.push(e.message);
    }
    result.compileOk = result.errors.length === 0;
  }

  if (compiled.ok && c.expected) {
    const doc = programs.get(root)!;
    const byLabel = new Map(doc.panel.items.map((i) => [i.label, i]));
    const controls: Record<string, unknown> = {};
    for (const [label, v] of Object.entries(c.inputs ?? {})) {
      const item = byLabel.get(label);
      if (item) controls[item.id] = v;
      else result.mismatches.push(`There is no control "${label}".`);
    }
    for (const item of doc.panel.items) if (item.role === 'control' && !(item.id in controls)) controls[item.id] = item.value;
    const io = quietIO(controls);
    const res = await run(compiled.graph, io, `fidelity-${c.name}`, { clock: new FakeClock(0) }).done;
    if (res.status !== 'ok') result.mismatches.push(`The run ended ${res.status}${res.error ? `: ${res.error.message}` : ''}.`);
    for (const [label, want] of Object.entries(c.expected)) {
      const item = byLabel.get(label);
      const got = item ? io.out.get(`${root}|${item.id}`) : undefined;
      if (!valuesEqual(got, want)) result.mismatches.push(`${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}.`);
    }
    result.outputsEqual = result.mismatches.length === 0;
  }
  result.ms = performance.now() - t0;
  return result;
}

// Headless test runner. Every `*.test.lfp` program in the project is compiled and run on its own, on simulated
// instruments only (unless allowReal), and the rows recorded by the test.* nodes become the program's checks.
import { SessionPool } from '../../io/session-pool';
import { parseResource } from '../../io/resource';
import type { ProgramDoc, ProjectDoc } from '../../shared/model/types';
import { realClock, type Clock } from '../clock';
import { compile } from '../compile';
import type { RunEvent, RunIO } from '../contracts';
import { registerAll } from '../nodes/index';
import { collectChecks } from '../nodes/test';
import { NodeRegistry, type SessionPoolLike } from '../registry';
import { lookupDoc } from '../project-docs';
import { execGraph } from '../exec';
import { reachIsSimulatedOnly, reachOf, type Reach } from '../reach';
import { run } from '../scheduler';

export interface TestCheck { name: string; pass: boolean; detail: string; program?: string; path?: string; nodeId?: string }
export interface TestProgramResult { path: string; durationMs: number; status: 'pass' | 'fail' | 'error'; checks: TestCheck[]; error?: string }
export interface TestReport { programs: TestProgramResult[] }
export interface RunTestsOptions {
  /** Let tests open real instruments. Off by default: a test that touches one ends with an error. */
  allowReal?: boolean;
  /** Only run test programs whose listed path contains this text. */
  only?: string;
  /** The project's folder. Programs are looked up as `projectDir/listed` first, and run from their own folders. */
  projectDir?: string;
  registry?: NodeRegistry;
  clock?: Clock;
  /** Per program, in ms. Default 60000. */
  timeoutMs?: number;
  /** Builds the session pool. Defaults to the real SessionPool (simulated instruments need no hardware). */
  sessions?: (aliases: Record<string, string>, signal: AbortSignal) => SessionPoolLike;
  onProgress?: (result: TestProgramResult) => void;
  /** Stop. The running test is aborted and the rest are not started. */
  signal?: AbortSignal;
}

export const TESTS_STOPPED = 'The tests were stopped.';

export const isTestProgram = (path: string): boolean => /\.test\.lfp$/i.test(path);

export function realInstrumentMessage(resource: string): string {
  return `This test opens a real instrument (${resource}). Tests run on simulated instruments only. Run again with --allow-real to use the bench.`;
}

/** Final review C1: what a test program reaches besides simulated instruments, as one sentence. */
export function reachMessage(r: Reach): string {
  if (!r.native.length && !r.databases.length) return realInstrumentMessage(r.real.join(', '));
  const parts = [
    r.real.length ? `opens ${r.real.join(', ')}` : '',
    r.native.length ? `calls native code (${r.native.join(', ')})` : '',
    r.databases.length ? `writes to ${r.databases.join(', ')}` : '',
  ].filter(Boolean);
  return `This test ${parts.join(' and ')}. Tests run on simulated instruments only. Run again with --allow-real to use the bench.`;
}

/**
 * Final review C1: what the listed test programs reach when they run (engine/reach.ts), compiled the way runTests
 * compiles them. runTests refuses a program that reaches
 * anything but simulated instruments unless allowReal is set.
 */
export function testsReach(project: ProjectDoc, docs: Record<string, ProgramDoc>, opts: Pick<RunTestsOptions, 'only' | 'projectDir' | 'registry'> = {}): Reach {
  const reg = opts.registry ?? defaultRegistry();
  const aliases = Object.fromEntries(project.instruments.map((i) => [i.alias, i.resource]));
  const out: Reach = { real: [], simulated: [], native: [], databases: [] };
  for (const listed of project.programs.filter((p) => isTestProgram(p) && (!opts.only || p.includes(opts.only)))) {
    const found = lookupDoc(docs, listed, opts.projectDir);
    if (!found) continue;
    const r = reachOfProgram(found.key, docs, reg, aliases, opts.projectDir);
    for (const k of ['real', 'simulated', 'native', 'databases'] as const) for (const x of r[k]) if (!out[k].includes(x)) out[k].push(x);
  }
  return out;
}

function reachOfProgram(key: string, docs: Record<string, ProgramDoc>, reg: NodeRegistry, aliases: Record<string, string>, projectDir?: string): Reach {
  const seen: Record<string, ProgramDoc> = {};
  const getDoc = (p: string): ProgramDoc | undefined => {
    const d = docs[p] ?? lookupDoc(docs, p, projectDir)?.doc;
    if (d) seen[p] = d;
    return d;
  };
  const c = compile(key, getDoc, reg);
  const programs: Record<string, ProgramDoc> = { ...seen };
  if (c.ok) for (const [p, prog] of execGraph(c.graph).programs) if (!programs[p] && prog.doc) programs[p] = prog.doc;
  if (!programs[key] && docs[key]) programs[key] = docs[key];
  return reachOf({ root: key, docs: programs, registry: reg, aliases, graph: c.ok ? c.graph : undefined });
}

function defaultRegistry(): NodeRegistry {
  const reg = new NodeRegistry();
  registerAll(reg);
  return reg;
}

/** Wraps a pool so a non-simulated resource is refused, and remembers the first one that was tried. */
function guardPool(inner: SessionPoolLike & { resolve?: (s: string) => string }, aliases: Record<string, string>, state: { real?: string }): SessionPoolLike {
  const resolve = (s: string): string => {
    if (inner.resolve) return inner.resolve(s);
    const hit = Object.entries(aliases).find(([a]) => a.toLowerCase() === s.trim().toLowerCase());
    return hit ? hit[1] : s.trim();
  };
  return {
    ...inner,
    open: async (resourceOrAlias, opts) => {
      const resource = resolve(resourceOrAlias);
      const parsed = parseResource(resource);
      if (!('error' in parsed) && parsed.kind !== 'sim') {
        state.real ??= resource;
        throw new Error(realInstrumentMessage(resource));
      }
      return inner.open(resourceOrAlias, opts);
    },
    query: (...a) => inner.query(...a), write: (...a) => inner.write(...a), read: (...a) => inner.read(...a),
    close: (id) => inner.close(id), closeAll: () => inner.closeAll(), info: (id) => inner.info(id),
    // A class instance's methods are not own properties, so the spread above does not copy them.
    clear: (id, signal) => inner.clear(id, signal), discover: () => inner.discover(),
    ...(inner.writeBytes ? { writeBytes: (id: string, b: Uint8Array | readonly number[], sig: AbortSignal) => inner.writeBytes!(id, b, sig) } : {}),
    ...(inner.readBytes ? { readBytes: (id: string, n: number, sig: AbortSignal) => inner.readBytes!(id, n, sig) } : {}),
    ...(inner.readBlock ? { readBlock: (id: string, sig: AbortSignal) => inner.readBlock!(id, sig) } : {}),
  };
}

export async function runTests(project: ProjectDoc, docs: Record<string, ProgramDoc>, opts: RunTestsOptions = {}): Promise<TestReport> {
  const reg = opts.registry ?? defaultRegistry();
  const aliases = Object.fromEntries(project.instruments.map((i) => [i.alias, i.resource]));
  const listed = project.programs.filter((p) => isTestProgram(p) && (!opts.only || p.includes(opts.only)));
  const report: TestReport = { programs: [] };

  for (const path of listed) {
    const t0 = Date.now();
    const finish = (status: TestProgramResult['status'], checks: TestCheck[], error?: string): void => {
      const r: TestProgramResult = { path, durationMs: Date.now() - t0, status, checks, ...(error ? { error } : {}) };
      report.programs.push(r);
      opts.onProgress?.(r);
    };
    if (opts.signal?.aborted) { finish('error', [], TESTS_STOPPED); continue; }
    const found = lookupDoc(docs, path, opts.projectDir);
    if (!found) { finish('error', [], `The program ${path} is listed in the project but was not loaded.`); continue; }
    const getDoc = (p: string): ProgramDoc | undefined => docs[p] ?? lookupDoc(docs, p, opts.projectDir)?.doc;
    const c = compile(found.key, getDoc, reg);
    if (!c.ok) { finish('error', [], c.errors[0].message); continue; }
    if (!opts.allowReal) {
      // Final review C1: the session guard below sees only instruments opened through sessions; Modbus, the bridge,
      // network peers, native code and database writes do not go through it, so they are refused before the run.
      const reach = reachOfProgram(found.key, docs, reg, aliases, opts.projectDir);
      if (!reachIsSimulatedOnly(reach)) { finish('error', [], reachMessage(reach)); continue; }
    }

    const runId = `test-${report.programs.length}-${t0}`;
    const checks: TestCheck[] = [];
    let current: { program: string; path: string; nodeId: string } | undefined;
    // test.* nodes are synchronous, so the node that started last is the one that recorded the row.
    const stop = collectChecks(runId, (row) => checks.push({ ...row, ...(current ?? {}) }));
    const ac = new AbortController();
    const state: { real?: string } = {};
    const pool = (opts.sessions ?? ((a, signal) => new SessionPool({ aliases: a, signal })))(aliases, ac.signal);
    const sessions = opts.allowReal ? pool : guardPool(pool as SessionPoolLike & { resolve?: (s: string) => string }, aliases, state);
    const io: RunIO = {
      readControl: () => undefined,
      writeIndicator: () => {},
      emit: (e: RunEvent) => { if (e.t === 'node' && e.phase === 'start') current = { program: e.program, path: e.path, nodeId: e.nodeId }; },
      ui: {
        dialog: async () => { throw new Error('Dialogs are not available while tests run.'); },
        printToPdf: async () => { throw new Error('Printing to PDF is not available while tests run.'); },
      },
      sessions,
    };
    const clock = opts.clock ?? realClock;
    const handle = run(c.graph, io, runId, { clock });
    const timeoutMs = opts.timeoutMs ?? 60000;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; handle.abort(); ac.abort(); }, timeoutMs);
    const onStop = () => { handle.abort(); ac.abort(); };
    opts.signal?.addEventListener('abort', onStop, { once: true });
    let result;
    try {
      result = await handle.done;
    } finally {
      opts.signal?.removeEventListener('abort', onStop);
      clearTimeout(timer);
      stop();
      await sessions.closeAll().catch(() => {});
    }

    if (state.real) { finish('error', checks, realInstrumentMessage(state.real)); continue; }
    if (timedOut) { finish('error', checks, `The test did not finish within ${timeoutMs / 1000} s and was stopped.`); continue; }
    if (result.status === 'error') { finish('error', checks, result.error?.message ?? 'The program stopped with an error.'); continue; }
    if (result.status === 'aborted') { finish('error', checks, opts.signal?.aborted ? TESTS_STOPPED : 'The test was aborted.'); continue; }
    if (checks.length === 0) { finish('error', checks, 'This program recorded no checks. Add a Check node (test.equal, test.near, test.true, test.inRange).'); continue; }
    finish(checks.every((x) => x.pass) ? 'pass' : 'fail', checks);
  }
  return report;
}

export function summarize(report: TestReport): { programs: number; passed: number; failed: number; errors: number; checks: number; failedChecks: number } {
  const all = report.programs.flatMap((p) => p.checks);
  return {
    programs: report.programs.length,
    passed: report.programs.filter((p) => p.status === 'pass').length,
    failed: report.programs.filter((p) => p.status === 'fail').length,
    errors: report.programs.filter((p) => p.status === 'error').length,
    checks: all.length,
    failedChecks: all.filter((c) => !c.pass).length,
  };
}

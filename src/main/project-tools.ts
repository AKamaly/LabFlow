// Shell integration 2 (I16): Tools > Analyze Project and Tools > Run Tests. Both read the open project's programs
// (open docs win over the disk, so unsaved edits count). Analyze runs here in main. Run Tests runs in the
// engine utility process (a `runTests` request), so a long synchronous node or a crash in a test never stalls or takes
// down main, and Stop aborts it (`abortTests`). Tests open simulated instruments only unless allowed onto the bench.
import { dirname, relative, resolve, sep } from 'node:path';
import { ipcMain } from 'electron';
import { analyzeProgram, type Finding } from '../engine/analyzer/run';
import { methodPath, type ClassDoc } from '../shared/model/classdoc';
import type { NodeRegistry } from '../engine/registry';
import type { EngineEvent } from '../engine/contracts';
import { isTestProgram, type TestReport } from '../engine/testing/runner';
import { IPC, type LfResult } from '../shared/ipc';
import type { ProgramDoc, ProjectDoc } from '../shared/model/types';
import { collectRunDocs, type DocResolver } from './run-docs';
import { askEngine, type EngineLike } from './project-ipc';

/**
 * The programs a project holds, as `{ listed, abs }`. A project lists classes (.lfclass), types and other
 * files beside its programs; a class counts through its method programs (`listed` is then the method's path relative
 * to the project folder), and every other non-program entry is skipped. Analyze once read a class file as a program
 * and crashed on its missing diagram ("reading 'nodes'").
 */
export function projectPrograms(project: { doc: ProjectDoc; path: string }, resolveDoc: DocResolver): { listed: string; abs: string }[] {
  const dir = dirname(project.path);
  const out: { listed: string; abs: string }[] = [];
  const seen = new Set<string>();
  const add = (listed: string, abs: string) => {
    if (seen.has(abs)) return;
    seen.add(abs);
    out.push({ listed, abs });
  };
  for (const listed of project.doc.programs) {
    const abs = resolve(dir, listed);
    const lower = listed.toLowerCase();
    if (lower.endsWith('.lfp')) add(listed, abs);
    else if (lower.endsWith('.lfclass')) {
      const cls = resolveDoc(abs) as unknown as ClassDoc | undefined;
      for (const m of Array.isArray(cls?.methods) ? cls!.methods : []) {
        const mAbs = methodPath(abs, m);
        add(relative(dir, mAbs).split(sep).join('/'), mAbs);
      }
    }
  }
  return out;
}

/** Every program of the project (see projectPrograms) and each subprogram it reaches, by absolute path. */
export function projectDocs(project: { doc: ProjectDoc; path: string }, resolveDoc: DocResolver, only?: (listed: string) => boolean): Record<string, ProgramDoc> {
  const out: Record<string, ProgramDoc> = {};
  for (const { listed, abs } of projectPrograms(project, resolveDoc)) {
    if (only && !only(listed)) continue;
    Object.assign(out, collectRunDocs(abs, resolveDoc));
  }
  return out;
}

export interface ProjectTools {
  analyze(): Finding[];
  testPrograms(): string[];
  runTests(only?: string, opts?: { timeoutMs?: number }): Promise<TestReport>;
  /** Stops the tests that are running (the running one is aborted, the rest do not start). */
  abortTests(): void;
}

/** Per test program (the runner's own limit), plus slack for the whole set. */
const TEST_MS = 60_000;

export function projectTools(shell: { project(): { doc: ProjectDoc; path: string } | null; resolver(): DocResolver; registry: NodeRegistry },
  engine: EngineLike): ProjectTools {
  const running = new Set<string>();
  const need = () => {
    const p = shell.project();
    if (!p) throw new Error('Open a project first. Analyze and Run Tests work on a project\'s programs.');
    return p;
  };
  return {
    analyze() {
      const p = need();
      const resolveDoc = shell.resolver();
      return projectPrograms(p, resolveDoc).flatMap(({ listed, abs }) => {
        const doc = collectRunDocs(abs, resolveDoc)[abs];
        return doc?.diagram ? analyzeProgram(listed, doc, p.doc, shell.registry) : [];
      });
    },
    testPrograms: () => shell.project()?.doc.programs.filter(isTestProgram) ?? [],
    async runTests(only, opts = {}) {
      const p = need();
      const docs = projectDocs(p, shell.resolver(), (l) => isTestProgram(l) && (!only || l.includes(only)));
      const count = p.doc.programs.filter((l) => isTestProgram(l) && (!only || l.includes(only))).length;
      const per = opts.timeoutMs ?? TEST_MS;
      let id = '';
      try {
        const e = await askEngine(engine, (reqId) => {
          id = reqId;
          running.add(reqId);
          return { t: 'runTests', reqId, project: p.doc, docs, projectDir: dirname(p.path), ...(only ? { only } : {}), ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) };
        }, (x, reqId): x is Extract<EngineEvent, { t: 'runTestsResult' }> => x.t === 'runTestsResult' && x.reqId === reqId,
        per * Math.max(1, count) + 10_000, 'The tests did not finish in time.');
        if (e.error || !e.report) throw new Error(e.error ?? 'The tests did not report.');
        return e.report;
      } finally {
        running.delete(id);
      }
    },
    abortTests() {
      for (const reqId of running) engine.request({ t: 'abortTests', reqId });
    },
  };
}

export function registerProjectToolsIpc(tools: ProjectTools): void {
  const wrap = async <T>(fn: () => T | Promise<T>): Promise<LfResult<T>> => {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
  ipcMain.handle(IPC.toolsAnalyze, () => wrap(() => tools.analyze()));
  ipcMain.handle(IPC.toolsTestPrograms, () => tools.testPrograms());
  ipcMain.handle(IPC.toolsRunTests, (_e, only?: string) => wrap(() => tools.runTests(typeof only === 'string' ? only : undefined)));
  ipcMain.handle(IPC.toolsAbortTests, () => tools.abortTests());
}

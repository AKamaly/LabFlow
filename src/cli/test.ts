// lf test <project> [--junit out.xml] [--allow-real] [--only text]: runs every *.test.lfp program headless.
import { writeFile } from 'node:fs/promises';
import { runTests, summarize } from '../engine/testing/runner';
import { toJUnit } from '../engine/testing/junit';
import { loadProject } from './load-project';
import type { Io } from './merge-driver';

export async function runTestCommand(args: string[], io: Io): Promise<number> {
  let junit: string | undefined;
  let only: string | undefined;
  let allowReal = false;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--allow-real') allowReal = true;
    else if (a === '--junit' || a === '--only') {
      const v = args[++i];
      if (!v) { io.err(`${a} needs a value.\n`); return 2; }
      if (a === '--junit') junit = v; else only = v;
    } else rest.push(a);
  }
  if (rest.length !== 1) {
    io.err('Usage: lf test <project> [--junit out.xml] [--allow-real] [--only text]\n');
    return 2;
  }
  const loaded = await loadProject(rest[0]);
  if ('error' in loaded) {
    io.err(`${loaded.error}\n`);
    return 2;
  }
  for (const p of loaded.problems) io.err(`Skipped ${p}\n`);
  const report = await runTests(loaded.project, loaded.docs, {
    allowReal, only, projectDir: loaded.dir,
    onProgress: (p) => {
      io.out(`${p.status === 'pass' ? 'PASS' : p.status === 'fail' ? 'FAIL' : 'ERROR'} ${p.path} (${p.durationMs} ms)\n`);
      for (const c of p.checks.filter((x) => !x.pass)) io.out(`  failed: ${c.name}: ${c.detail}${c.nodeId ? ` [node ${c.nodeId}]` : ''}\n`);
      if (p.error) io.out(`  ${p.error}\n`);
    },
  });
  if (junit) await writeFile(junit, toJUnit(report), 'utf8');
  const s = summarize(report);
  io.out(`${s.programs} test program${s.programs === 1 ? '' : 's'}: ${s.passed} passed, ${s.failed} failed, ${s.errors} errored. ${s.checks} checks, ${s.failedChecks} failed.\n`);
  if (s.programs === 0) io.err('No *.test.lfp programs in the project.\n');
  return s.failed + s.errors > 0 || s.programs === 0 || loaded.problems.length > 0 ? 1 : 0;
}

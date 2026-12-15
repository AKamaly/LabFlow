// lf analyze <project> [--json]: prints the analyzer's findings, exits 1 if any is an error.
import { analyze } from '../engine/analyzer/run';
import { NodeRegistry } from '../engine/registry';
import { registerAll } from '../engine/nodes/index';
import { loadProject } from './load-project';
import type { Io } from './merge-driver';

export async function runAnalyze(args: string[], io: Io): Promise<number> {
  const json = args.includes('--json');
  const rest = args.filter((a) => a !== '--json');
  if (rest.length !== 1) {
    io.err('Usage: lf analyze <project> [--json]\n');
    return 2;
  }
  const loaded = await loadProject(rest[0]);
  if ('error' in loaded) {
    io.err(`${loaded.error}\n`);
    return 2;
  }
  for (const p of loaded.problems) io.err(`Skipped ${p}\n`);
  const reg = new NodeRegistry();
  registerAll(reg);
  const findings = analyze(loaded.project, loaded.docs, reg, loaded.dir);
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  if (json) {
    io.out(`${JSON.stringify(findings, null, 2)}\n`);
  } else {
    for (const f of findings) {
      const where = [f.frame && `frame ${f.frame}`, f.nodeId && `node ${f.nodeId}`].filter(Boolean).join(', ');
      io.out(`${f.program}${where ? ` (${where})` : ''}: ${f.severity} ${f.rule}: ${f.message}\n`);
    }
    io.out(`${findings.length} finding${findings.length === 1 ? '' : 's'}: ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}, ${findings.length - errors - warnings} info.\n`);
  }
  return errors > 0 || loaded.problems.length > 0 ? 1 : 0;
}

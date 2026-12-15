// analyze(): runs every rule over every program of a project and returns the findings, in program order.
import type { Diagram, FramePath, ProgramDoc, ProjectDoc } from '../../shared/model/types';
import type { NodeRegistry } from '../registry';
import { lookupDoc } from '../project-docs';
import { RULES, isStructure, type Finding, type Rule } from './rules';

export type { Finding, Severity } from './rules';
export { RULES } from './rules';

const join = (path: FramePath, node: string, frame: string): FramePath => (path === '' ? `${node}/${frame}` : `${path}/${node}/${frame}`);

function frames(d: Diagram, path: FramePath, depth: number, out: { path: FramePath; depth: number; diagram: Diagram }[]): void {
  out.push({ path, depth, diagram: d });
  for (const n of d.nodes) {
    for (const f of n.frames ?? []) frames(f.diagram, join(path, n.id, f.id), isStructure(n) ? depth + 1 : depth, out);
  }
}

/** Findings for one program. `program` is the name the findings carry. */
export function analyzeProgram(program: string, doc: ProgramDoc, project: ProjectDoc, reg: NodeRegistry, rules: Rule[] = RULES): Finding[] {
  const findings: Finding[] = [];
  const base = { doc, reg, project };
  const add = (rule: Rule, hits: { frame?: FramePath; nodeId?: string; message: string }[], frame: FramePath): void => {
    for (const h of hits) {
      const f: Finding = { rule: rule.id, severity: rule.severity, program, frame: h.frame ?? frame, message: h.message };
      if (h.nodeId !== undefined) f.nodeId = h.nodeId;
      findings.push(f);
    }
  };
  for (const rule of rules.filter((r) => r.scope === 'program')) add(rule, rule.check(base), '');
  const all: { path: FramePath; depth: number; diagram: Diagram }[] = [];
  frames(doc.diagram, '', 0, all);
  for (const fr of all) {
    for (const rule of rules.filter((r) => r.scope === 'frame')) add(rule, rule.check({ ...base, ...fr }), fr.path);
  }
  return findings;
}

export function analyze(project: ProjectDoc, docs: Record<string, ProgramDoc>, reg: NodeRegistry, dir?: string): Finding[] {
  return project.programs.flatMap((listed) => {
    const found = lookupDoc(docs, listed, dir);
    return found ? analyzeProgram(listed, found.doc, project, reg) : [];
  });
}

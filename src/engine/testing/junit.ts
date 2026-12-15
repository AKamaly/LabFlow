// JUnit XML for a TestReport: one <testsuite> per test program, one <testcase> per check.
// Programs that errored (compile error, real instrument without --allow-real) get one <error> testcase.
import type { TestReport } from './runner';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const secs = (ms: number): string => (ms / 1000).toFixed(3);

export function toJUnit(report: TestReport): string {
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  let tests = 0, failures = 0, errors = 0, time = 0;
  const suites: string[] = [];
  for (const p of report.programs) {
    const cases: string[] = [];
    let f = 0, e = 0;
    for (const c of p.checks) {
      if (c.pass) cases.push(`    <testcase name="${esc(c.name)}" classname="${esc(p.path)}" time="0.000"/>`);
      else {
        f++;
        const where = c.nodeId ? ` (node ${c.nodeId}${c.path ? ` in ${c.path}` : ''})` : '';
        cases.push(`    <testcase name="${esc(c.name)}" classname="${esc(p.path)}" time="0.000">\n      <failure message="${esc(c.detail)}">${esc(c.detail + where)}</failure>\n    </testcase>`);
      }
    }
    if (p.status === 'error') {
      e++;
      const msg = p.error ?? 'The test program could not run.';
      cases.push(`    <testcase name="${esc(p.path)}" classname="${esc(p.path)}" time="0.000">\n      <error message="${esc(msg)}">${esc(msg)}</error>\n    </testcase>`);
    }
    const n = p.checks.length + (p.status === 'error' ? 1 : 0);
    tests += n; failures += f; errors += e; time += p.durationMs;
    suites.push(`  <testsuite name="${esc(p.path)}" tests="${n}" failures="${f}" errors="${e}" skipped="0" time="${secs(p.durationMs)}">\n${cases.join('\n')}\n  </testsuite>`);
  }
  out.push(`<testsuites name="LabFlow" tests="${tests}" failures="${failures}" errors="${errors}" time="${secs(time)}">`, ...suites, '</testsuites>', '');
  return out.join('\n');
}

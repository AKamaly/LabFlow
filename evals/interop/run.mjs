// Fidelity scoreboard: translate, compile and run every fixture and every synthetic case, compare with the
// recorded outputs, and write docs/interop/FIDELITY.md. Exits 1 when a measured set is below the bar
// (90% outputs equal, 100% compile apart from known unmapped functions).
//
// Run: node evals/interop/run.mjs [--fixtures <dir>] [--out <file>]
// CI runs it on every interop change.
//
// LabVIEW is a trademark of National Instruments.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const config = { configFile: false, root, logLevel: 'error' };
const load = async (p) => (await runnerImport(join(root, p), config)).module;

const args = process.argv.slice(2);
const opt = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? resolve(args[at + 1]) : undefined;
};
const cases = JSON.parse(readFileSync(join(root, 'evals/interop/cases.json'), 'utf8'));
const fixturesDir = opt('--fixtures') ?? join(root, cases.fixturesDir);
const out = opt('--out') ?? join(root, 'docs/interop/FIDELITY.md');

const { loadFunctionMap } = await load('src/interop/function-map.ts');
const { runScoreboard } = await load('src/interop/scoreboard.ts');
const { SYNTHETIC_SUITE } = await load('test/fixtures/interop/synthetic-vis.ts');

const board = await runScoreboard({ map: loadFunctionMap(), fixturesDir, synthetic: SYNTHETIC_SUITE, only: cases.synthetic });
writeFileSync(out, board.markdown);
const line = (s) => (s.measured ? `${s.title}: ${s.rows.length} case(s), ${s.compiled} compile ok, ${s.equal} of ${s.compared} outputs equal.` : `${s.title}: 0 fixtures (pending legal).`);
console.log(line(board.fixtures));
console.log(line(board.synthetic));
for (const s of [board.fixtures, board.synthetic]) for (const r of s.rows) if (!r.compileOk || r.outputsEqual === false) console.log(`  ${r.name}: ${r.note}`);
console.log(`Wrote ${out}. ${board.pass ? 'Meets the bar.' : 'Below the bar.'}`);
process.exit(board.pass ? 0 : 1);

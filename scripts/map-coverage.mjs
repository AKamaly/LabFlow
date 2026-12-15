// Function map coverage: reads every fixture under docs/interop/fixtures, counts the functions they use,
// and prints mapped and unmapped functions ranked by how often they appear. Then does the same for the synthetic
// suite (test/fixtures/interop/synthetic-vis.ts). Exits 1 when a measured set is under 95%, or a fixture cannot be
// decoded.
//
// Run: node scripts/map-coverage.mjs [--fixtures <dir>]
// While docs/interop/LEGAL.md is pending there are no fixtures, and the report says "0 fixtures (pending legal)".
//
// LabVIEW is a trademark of National Instruments.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = { configFile: false, root, logLevel: 'error' };
const load = async (p) => (await runnerImport(join(root, p), config)).module;

const args = process.argv.slice(2);
const at = args.indexOf('--fixtures');
const fixturesDir = at >= 0 ? resolve(args[at + 1]) : join(root, 'docs/interop/fixtures');

const { loadFunctionMap } = await load('src/interop/function-map.ts');
const { coverageReport, formatCoverage, formatPercent, COVERAGE_BAR } = await load('src/interop/coverage.ts');
const { listFixtures, loadFixture, PENDING_LEGAL } = await load('src/interop/fixtures.ts');
const { suiteVis } = await load('test/fixtures/interop/synthetic-vis.ts');

const map = loadFunctionMap();
let failed = false;

const fixtures = listFixtures(fixturesDir);
if (fixtures.length === 0) {
  console.log(`Fixtures: 0 fixtures (${PENDING_LEGAL}).`);
} else {
  const loaded = fixtures.map((f) => loadFixture(f));
  const decoded = loaded.filter((l) => l.vi);
  console.log(`Fixtures: ${fixtures.length} fixture${fixtures.length === 1 ? '' : 's'}, ${decoded.length} decoded.`);
  for (const l of loaded) if (l.error) console.log(`  ${l.fixture.file.split('/').pop()}: ${l.error}`);
  if (decoded.length < fixtures.length) failed = true;
  if (decoded.length) {
    const r = coverageReport(decoded.map((l) => l.vi), map);
    console.log(formatCoverage('Fixtures', r));
    if (r.ratio < COVERAGE_BAR) failed = true;
  }
}

const suite = coverageReport(suiteVis(), map);
console.log(formatCoverage('Synthetic suite', suite));
if (suite.ratio < COVERAGE_BAR) failed = true;
console.log(`Bar: ${formatPercent(COVERAGE_BAR)} of function uses mapped. ${failed ? 'NOT MET' : 'Met'}.`);
process.exit(failed ? 1 : 0);

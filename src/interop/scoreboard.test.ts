import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { SYNTHETIC_SUITE } from '../../test/fixtures/interop/synthetic-vis';
import { loadFunctionMap } from './function-map';
import { OUTPUTS_BAR, runScoreboard } from './scoreboard';

const root = resolve(__dirname, '../..');
const map = loadFunctionMap();
const none = join(tmpdir(), 'lf-no-fixtures-here');

describe('fidelity scoreboard', () => {
  it('reports 0 fixtures pending legal and the synthetic suite meets the bar', async () => {
    const b = await runScoreboard({ map, fixturesDir: none, synthetic: SYNTHETIC_SUITE });
    expect(b.fixtures.measured).toBe(false);
    expect(b.synthetic.rows).toHaveLength(SYNTHETIC_SUITE.length);
    expect(b.synthetic.compiled).toBe(SYNTHETIC_SUITE.length);
    expect(b.synthetic.equal / b.synthetic.compared).toBeGreaterThanOrEqual(OUTPUTS_BAR);
    expect(b.pass).toBe(true);
    expect(b.markdown).toContain('0 fixtures (pending legal)');
    expect(b.markdown).toContain('| add-two | 100.0% | yes | yes |');
    expect(b.markdown).toContain('| unmapped-function | 0.0% | yes | not run |');
    expect(b.markdown).toContain('LabVIEW is a trademark of National Instruments.');
    expect(b.markdown).not.toContain('—');
  });

  it('a wrong recorded output drops a set below the bar', async () => {
    const good = SYNTHETIC_SUITE.filter((c) => c.expected).slice(0, 5);
    const bad = good.map((c) => ({ ...c, name: `${c.name}-wrong`, expected: Object.fromEntries(Object.keys(c.expected!).map((k) => [k, 'nope'])) }));
    const b = await runScoreboard({ map, fixturesDir: none, synthetic: [...good, bad[0]] });
    expect(b.synthetic.equal).toBe(5);
    expect(b.synthetic.compared).toBe(6);
    expect(b.pass).toBe(false);
    expect(b.markdown).toContain('Below the bar.');
    expect(b.synthetic.rows[5].note).toContain('expected "nope"');
  });

  it('an undecodable fixture fails the compile bar', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lf-fx67-'));
    try {
      await mkdir(join(dir, 'broken'));
      await writeFile(join(dir, 'broken', 'broken.vi'), 'not a resource file');
      const b = await runScoreboard({ map, fixturesDir: dir, synthetic: [] });
      expect(b.fixtures.rows).toHaveLength(1);
      expect(b.fixtures.rows[0]).toMatchObject({ name: 'broken', mapped: null, compileOk: false });
      expect(b.fixtures.rows[0].note).toContain('Could not be decoded');
      expect(b.pass).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('cases.json names only existing cases', async () => {
    await expect(runScoreboard({ map, fixturesDir: none, synthetic: SYNTHETIC_SUITE, only: ['add-two', 'no-such-case'] }))
      .rejects.toThrow('no-such-case');
    const cases = JSON.parse(await readFile(join(root, 'evals/interop/cases.json'), 'utf8')) as { synthetic: string[] };
    expect(cases.synthetic.sort()).toEqual(SYNTHETIC_SUITE.map((c) => c.name).sort());
  });

  it('evals/interop/run.mjs writes the table and exits 0', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lf-fx67-'));
    try {
      const out = join(dir, 'FIDELITY.md');
      const { stdout } = await promisify(execFile)(process.execPath, [join(root, 'evals/interop/run.mjs'), '--fixtures', join(dir, 'none'), '--out', out], { cwd: root });
      expect(stdout).toContain('Fixtures: 0 fixtures (pending legal).');
      expect(stdout).toContain('Synthetic suite: 20 case(s), 20 compile ok');
      expect(await readFile(out, 'utf8')).toContain('# Translation fidelity');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

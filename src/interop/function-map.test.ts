import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { testRegistry } from '../engine/nodes/test-helpers';
import { suiteVis } from '../../test/fixtures/interop/synthetic-vis';
import { COVERAGE_BAR, coverageReport, formatCoverage, functionUses } from './coverage';
import { checkFunctionMap, FunctionMap, loadFunctionMap, type MapEntry } from './function-map';
import primIds from '../../interop/prim-ids.json';

const ROOT = resolve(__dirname, '../..');
const entry = (name: string, kind = 'num.add', extra: Partial<MapEntry['source']> = {}): MapEntry => ({
  source: { name, ...extra }, target: { kind }, ports: [], fidelity: 'exact',
});

describe('function map', () => {
  const map = loadFunctionMap();
  const reg = testRegistry();

  it('every entry targets a registered kind, with real ports and a parseable config', () => {
    expect(checkFunctionMap(map, reg)).toEqual([]);
    for (const e of map.entries) expect(reg.get(e.target.kind), e.source.name).toBeDefined();
  });

  it('every port mapping names a real port (a wrong port is caught)', () => {
    const bad = new FunctionMap([{ source: { name: 'Add' }, target: { kind: 'num.add' }, fidelity: 'exact',
      ports: [{ dir: 'in', from: 0, to: 'nope' }, { dir: 'out', from: 0, to: 'value' }] }]);
    expect(checkFunctionMap(bad, reg)).toEqual(['"Add" -> num.add: input port "nope" does not exist.']);
    const missing = new FunctionMap([entry('Thing', 'no.such')]);
    expect(checkFunctionMap(missing, reg)).toEqual(['"Thing" -> no.such: no node kind no.such.']);
  });

  it('a duplicate source is an error', () => {
    expect(() => new FunctionMap([entry('Add'), entry('add')])).toThrow('Function map: "add" is listed twice.');
    expect(() => new FunctionMap([entry('A', 'num.add', { primId: 7 }), entry('B', 'num.sub', { primId: 7 })]))
      .toThrow('primitive id 7 is listed twice');
    expect(() => new FunctionMap([entry('A.vi', 'num.add', { viLibPath: 'x/A.vi' }), entry('B.vi', 'num.sub', { viLibPath: 'X/A.vi' })]))
      .toThrow('is listed twice');
  });

  it('looks up by name, library path and primitive id; primitive ids come only from label evidence in public files', () => {
    expect(map.byName('Add')?.target.kind).toBe('num.add');
    expect(map.byName('merge errors')?.target.kind).toBe('err.merge');
    expect(map.byViLibPath('Utility/error.llb/Merge Errors.vi')?.target.kind).toBe('err.merge');
    expect(map.entries.every((e) => e.source.viLibPath === undefined)).toBe(true);
    const ids = (primIds as { ids: Record<string, { name: string; evidence: string }> }).ids;
    for (const e of map.entries.filter((x) => x.source.primId !== undefined)) {
      const known = ids[String(e.source.primId)];
      expect(known?.name).toBe(e.source.name);
      expect(known?.evidence.startsWith('label')).toBe(true);
    }
    expect(map.byPrimId(1052)?.source.name).toBe('Multiply');
    expect(new FunctionMap([entry('Add', 'num.add', { primId: 3 })]).byPrimId(3)?.source.name).toBe('Add');
  });

  it('covers every category the plan names, and close or partial entries say what differs', () => {
    const kinds = new Set(map.entries.map((e) => e.target.kind.split('.')[0]));
    for (const k of ['num', 'bool', 'cmp', 'str', 'arr', 'rec', 'err', 'time', 'file', 'instr', 'sig', 'dsp', 'rpt', 'math', 'conv', 'ini'])
      expect(kinds, k).toContain(k);
    expect(map.entries.length).toBeGreaterThanOrEqual(150);
    for (const e of map.entries) if (e.fidelity !== 'exact') expect(e.notes, e.source.name).toBeTruthy();
    expect(JSON.stringify(map.entries)).not.toContain('—');
  });

  it('covers at least 95% of function uses in the synthetic suite', () => {
    const r = coverageReport(suiteVis(), map);
    expect(r.ratio).toBeGreaterThanOrEqual(COVERAGE_BAR);
    expect(r.unmapped.map((u) => u.name)).toEqual(['Wait Until Next ms Multiple']);
    expect(functionUses(suiteVis()).find((u) => u.name === 'Add')!.count).toBeGreaterThanOrEqual(3);
    expect(formatCoverage('Synthetic suite', r)).toMatch(/^Synthetic suite: \d+ VIs, \d+ function uses, \d+ mapped \(9\d\.\d%\)\./);
  });

  it('the coverage script reports 0 fixtures (pending legal) and the synthetic numbers', async () => {
    const run = promisify(execFile);
    const { stdout } = await run(process.execPath, [join(ROOT, 'scripts/map-coverage.mjs')], { cwd: ROOT, timeout: 60_000 });
    expect(stdout).toContain('Fixtures: 0 fixtures (pending legal)');
    expect(stdout).toMatch(/Synthetic suite: \d+ VIs/);
    expect(stdout).toContain('Wait Until Next ms Multiple');
  }, 60_000);

  it('the coverage script fails a fixture folder that cannot be decoded yet', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lf-mapcov-'));
    try {
      await mkdir(join(dir, 'one'));
      await writeFile(join(dir, 'one', 'one.vi'), 'not a resource file');
      const run = promisify(execFile);
      const r = await run(process.execPath, [join(ROOT, 'scripts/map-coverage.mjs'), '--fixtures', dir], { cwd: ROOT, timeout: 60_000 })
        .then((x) => ({ code: 0, out: x.stdout }), (e: { code: number; stdout: string }) => ({ code: e.code, out: e.stdout }));
      expect(r.out).toContain('Fixtures: 1 fixture, 0 decoded');
      expect(r.out).toContain('one.vi: Not a LabVIEW resource file');
      expect(r.code).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProgramDoc, ProjectDoc } from '../../shared/model/types';
import { testRegistry } from '../nodes/test-helpers';
import { ProgramBuilder, F64, STR, BOOL } from '../test-fixtures';
import { toJUnit } from './junit';
import { runTests, summarize, type TestReport } from './runner';

const project = (programs: string[], instruments: ProjectDoc['instruments'] = []): ProjectDoc =>
  ({ format: 'labflow.project', version: 1, name: 'P', programs, instruments });

function prog(name: string, build: (b: ProgramBuilder) => void): ProgramDoc {
  const b = new ProgramBuilder(name);
  build(b);
  return b.doc;
}

const run = (docs: Record<string, ProgramDoc>, programs: string[], extra: Partial<ProjectDoc> = {}, opts = {}) =>
  runTests({ ...project(programs), ...extra }, docs, { registry: testRegistry(), ...opts });

describe('test nodes and runner', () => {
  it('passes when every check passes', async () => {
    const doc = prog('ok', (b) => {
      b.const('a', F64, 3).const('e', F64, 3).node('c', 'test.equal', { name: 'three' }).wire('a.value', 'c.actual').wire('e.value', 'c.expected');
      b.const('s', STR, 'x').const('t', STR, 'x').node('c2', 'test.equal').wire('s.value', 'c2.actual').wire('t.value', 'c2.expected');
      b.const('v', BOOL, true).node('c3', 'test.true', { name: 'is on' }).wire('v.value', 'c3.value');
    });
    const r = await run({ 'a.test.lfp': doc }, ['a.test.lfp']);
    expect(r.programs[0]).toMatchObject({ path: 'a.test.lfp', status: 'pass' });
    expect(r.programs[0].checks.map((c) => c.name)).toEqual(['three', 'Equal', 'is on']);
  });

  it('a failing test.near reports actual, expected and tolerance, and later checks still run', async () => {
    const doc = prog('near', (b) => {
      b.const('a', F64, 1.05).const('e', F64, 1).const('t', F64, 0.01).node('n', 'test.near', { name: 'volts' })
        .wire('a.value', 'n.actual').wire('e.value', 'n.expected').wire('t.value', 'n.tolerance');
      b.const('v', BOOL, true).node('c', 'test.true', { name: 'after' }).wire('v.value', 'c.value');
    });
    const r = await run({ 'n.test.lfp': doc }, ['n.test.lfp']);
    const p = r.programs[0];
    expect(p.status).toBe('fail');
    const near = p.checks.find((c) => c.name === 'volts')!;
    expect(near.pass).toBe(false);
    expect(near.detail).toContain('actual 1.05');
    expect(near.detail).toContain('expected 1');
    expect(near.detail).toContain('tolerance 0.01');
    expect(near.nodeId).toBe('n');
    expect(p.checks.find((c) => c.name === 'after')!.pass).toBe(true);
  });

  it('test.inRange and test.fail record rows', async () => {
    const doc = prog('r', (b) => {
      b.const('v', F64, 5).const('lo', F64, 1).const('hi', F64, 4).node('r', 'test.inRange', { name: 'range' })
        .wire('v.value', 'r.value').wire('lo.value', 'r.low').wire('hi.value', 'r.high');
      b.node('f', 'test.fail', { name: 'never', message: 'should not run' });
    });
    const p = (await run({ 'r.test.lfp': doc }, ['r.test.lfp'])).programs[0];
    expect(p.status).toBe('fail');
    expect(p.checks).toHaveLength(2);
    expect(p.checks).toContainEqual(expect.objectContaining({ name: 'range', pass: false, detail: 'value 5, allowed 1 to 4', nodeId: 'r' }));
    expect(p.checks).toContainEqual(expect.objectContaining({ name: 'never', pass: false, detail: 'should not run', nodeId: 'f' }));
  });

  it('only *.test.lfp programs run', async () => {
    const doc = prog('x', () => {});
    const r = await run({ 'a.lfp': doc, 'b.test.lfp': doc }, ['a.lfp', 'b.test.lfp']);
    expect(r.programs.map((p) => p.path)).toEqual(['b.test.lfp']);
  });

  it('a program with no checks is an error with a plain message', async () => {
    const r = await run({ 'e.test.lfp': prog('e', () => {}) }, ['e.test.lfp']);
    expect(r.programs[0].status).toBe('error');
    expect(r.programs[0].error).toContain('no checks');
  });

  it('a compile error is an error', async () => {
    const doc = prog('bad', (b) => { b.node('c', 'test.equal'); });
    const r = await run({ 'bad.test.lfp': doc }, ['bad.test.lfp']);
    expect(r.programs[0].status).toBe('error');
    expect(r.programs[0].error).toBeTruthy();
  });

  const real = prog('real', (b) => {
    b.const('r', STR, 'TCPIP0::192.0.2.1::5025::SOCKET').node('o', 'instr.open').wire('r.value', 'o.resource');
    b.const('v', BOOL, true).node('c', 'test.true').wire('v.value', 'c.value');
  });

  it('a test touching a real resource without --allow-real errors with a plain message', async () => {
    const r = await run({ 'real.test.lfp': real }, ['real.test.lfp']);
    expect(r.programs[0].status).toBe('error');
    expect(r.programs[0].error).toBe('This test opens a real instrument (TCPIP0::192.0.2.1::5025::SOCKET). Tests run on simulated instruments only. Run again with --allow-real to use the bench.');
  });

  // Final review C1: the guard covered only VISA sessions; Modbus, the bridge, native code and database writes ran.
  it('refuses Modbus, bridge, native and database-write tests without allowReal', async () => {
    const cases: Record<string, (b: ProgramBuilder) => void> = {
      modbus: (b) => b.const('r', STR, 'MODBUS-TCP::192.0.2.7::1').node('o', 'mb.open').wire('r.value', 'o.resource'),
      bridge: (b) => b.node('l', 'lv.call', { resource: 'LVBRIDGE::192.0.2.8::3363', vi: 'C:/rig/Scale.vi', inputs: [], outputs: [] }),
      native: (b) => b.node('n', 'native.call', { lib: '/tmp/x.dylib', symbol: 'boom', ret: 'void', args: [] }),
      db: (b) => b.const('cs', STR, 'sqlite:results.db').node('o', 'db.open').wire('cs.value', 'o.connection').node('e', 'db.exec')
        .const('q', STR, 'DELETE FROM t').wire('o.ref', 'e.ref').wire('q.value', 'e.sql'),
      // A SIM:: instrument does not hide a second one whose resource is built while it runs (C2).
      mixed: (b) => b.const('s', STR, 'SIM::DMM').node('o1', 'instr.open').wire('s.value', 'o1.resource')
        .const('h', STR, 'TCPIP0::').const('ip', STR, '192.0.2.4').node('j', 'str.concat', { count: 2 })
        .wire('h.value', 'j.in0').wire('ip.value', 'j.in1').node('o2', 'instr.open').wire('j.value', 'o2.resource'),
    };
    for (const [name, build] of Object.entries(cases)) {
      const doc = prog(name, (b) => {
        build(b);
        b.const('v', BOOL, true).node('c', 'test.true').wire('v.value', 'c.value');
      });
      const r = await run({ [`${name}.test.lfp`]: doc }, [`${name}.test.lfp`]);
      expect(r.programs[0].status, name).toBe('error');
      expect(r.programs[0].error, name).toMatch(/Run again with --allow-real/);
    }
  });

  it('a project alias that points at a real resource is also refused', async () => {
    const doc = prog('alias', (b) => {
      b.const('r', STR, 'bench-dmm').node('o', 'instr.open').wire('r.value', 'o.resource');
      b.const('v', BOOL, true).node('c', 'test.true').wire('v.value', 'c.value');
    });
    const r = await run({ 'alias.test.lfp': doc }, ['alias.test.lfp'], { instruments: [{ alias: 'bench-dmm', resource: 'TCPIP0::192.0.2.9::5025::SOCKET' }] });
    expect(r.programs[0].status).toBe('error');
    expect(r.programs[0].error).toContain('TCPIP0::192.0.2.9::5025::SOCKET');
  });

  it('with allowReal the guard steps aside and the pool decides', async () => {
    const opened: string[] = [];
    const sessions = () => ({
      open: async (r: string) => { opened.push(r); return 's1'; }, query: async () => '', write: async () => {}, read: async () => '',
      close: async () => {}, closeAll: async () => {}, info: () => ({ resource: '', simulated: false }),
    });
    const r = await run({ 'real.test.lfp': real }, ['real.test.lfp'], {}, { allowReal: true, sessions });
    expect(opened).toEqual(['TCPIP0::192.0.2.1::5025::SOCKET']);
    expect(r.programs[0].status).toBe('pass');
  });

  it('simulated instruments run without --allow-real', async () => {
    const doc = prog('sim', (b) => {
      b.const('r', STR, 'SIM::DMM').node('o', 'instr.open').wire('r.value', 'o.resource');
      b.node('q', 'instr.queryNumber', {}).const('cmd', STR, 'MEAS:VOLT:DC?').wire('o.session', 'q.session').wire('cmd.value', 'q.command');
      b.const('lo', F64, -1e9).const('hi', F64, 1e9).node('chk', 'test.inRange', { name: 'dmm reads a number' })
        .wire('q.value', 'chk.value').wire('lo.value', 'chk.low').wire('hi.value', 'chk.high');
    });
    const r = await run({ 'sim.test.lfp': doc }, ['sim.test.lfp']);
    expect(r.programs[0].error).toBeUndefined();
    expect(r.programs[0].status).toBe('pass');
  });
});

const REPORT: TestReport = { programs: [
  { path: 'a.test.lfp', durationMs: 12, status: 'pass', checks: [{ name: 'three', pass: true, detail: 'actual 3' }] },
  { path: 'b & c.test.lfp', durationMs: 34, status: 'fail', checks: [
    { name: 'volts <5V>', pass: false, detail: 'actual 1.05, expected 1, tolerance 0.01 (off by 0.05)', nodeId: 'n', path: '' },
    { name: 'ok', pass: true, detail: 'value true' }] },
  { path: 'c.test.lfp', durationMs: 0, status: 'error', checks: [], error: 'The test did not finish.' },
] };

describe('JUnit output', () => {
  it('JUnit XML validates against the fixture', () => {
    const xml = toJUnit(REPORT);
    const fixture = readFileSync(new URL('./fixtures/report.junit.xml', import.meta.url), 'utf8');
    expect(xml).toBe(fixture);
  });

  // xmllint (libxml2) ships with macOS but not with the GitHub Ubuntu or Windows runners. Where it is missing this
  // check is skipped and the byte-for-byte fixture match above stands (the fixture itself is checked on the Mac).
  const hasXmllint = spawnSync('xmllint', ['--version'], { stdio: 'ignore' }).status === 0;
  it.skipIf(!hasXmllint)('JUnit XML is well-formed XML (xmllint)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'junit-'));
    try {
      const file = join(dir, 'r.xml');
      writeFileSync(file, toJUnit(REPORT));
      expect(() => execFileSync('xmllint', ['--noout', file])).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('summarizes counts', () => {
    expect(summarize(REPORT)).toEqual({ programs: 3, passed: 1, failed: 1, errors: 1, checks: 3, failedChecks: 1 });
  });
});

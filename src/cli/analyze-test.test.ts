import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOOL, F64, ProgramBuilder } from '../engine/test-fixtures';
import { serializeProgram, serializeProject } from '../shared/model/schema';
import type { ProgramDoc } from '../shared/model/types';
import { main } from './index';

const sh = promisify(execFile);
let dir = '';
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'lf-cli2-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

function capture() {
  const out: string[] = [], err: string[] = [];
  return { io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
}

async function write(programs: Record<string, ProgramDoc>): Promise<string> {
  for (const [name, doc] of Object.entries(programs)) await writeFile(join(dir, name), serializeProgram(doc));
  const proj = join(dir, 'p.lfproj');
  await writeFile(proj, serializeProject({ format: 'labflow.project', version: 1, name: 'P', programs: Object.keys(programs), instruments: [] }));
  return proj;
}

const described = (b: ProgramBuilder): ProgramDoc => { b.doc.description = 'Fixture.'; return b.doc; };
const neverStops = (): ProgramDoc => described(new ProgramBuilder('Loop').struct('L', 'loop.while', { tunnels: [], shifts: [] },
  [(f) => f.const('no', BOOL, false).const('ms', F64, 10).node('w', 'time.wait').wire('ms.value', 'w.ms').wire('no.value', '@out.stop')]));
const passing = (): ProgramDoc => described(new ProgramBuilder('T').const('a', F64, 1).const('e', F64, 1)
  .node('c', 'test.equal', { name: 'one' }).wire('a.value', 'c.actual').wire('e.value', 'c.expected'));
const failing = (): ProgramDoc => described(new ProgramBuilder('T2').const('a', F64, 1.5).const('e', F64, 1).const('t', F64, 0.1)
  .node('c', 'test.near', { name: 'drift' }).wire('a.value', 'c.actual').wire('e.value', 'c.expected').wire('t.value', 'c.tolerance'));

describe('lf analyze', () => {
  it('prints findings and exits 1 when one is an error', async () => {
    const proj = await write({ 'loop.lfp': neverStops() });
    const c = capture();
    expect(await main(['analyze', proj], c.io)).toBe(1);
    expect(c.out.join('')).toContain('loop.lfp (node L): error while-never-stops:');
    expect(c.out.join('')).toContain('1 finding: 1 error');
  });

  it('exits 0 when there are only warnings and info', async () => {
    const proj = await write({ 'x.lfp': new ProgramBuilder('X').doc });
    const c = capture();
    expect(await main(['analyze', proj], c.io)).toBe(0);
    expect(c.out.join('')).toContain('missing-description');
  });

  it('exits 2 with a plain message for a missing project', async () => {
    const c = capture();
    expect(await main(['analyze', join(dir, 'nope.lfproj')], c.io)).toBe(2);
    expect(c.err.join('')).toContain('Cannot find');
  });

  it('runs through the real node cli/lf.mjs', async () => {
    const proj = await write({ 'loop.lfp': neverStops() });
    const lf = resolve(__dirname, '../../cli/lf.mjs');
    const r = await sh(process.execPath, [lf, 'analyze', '--json', proj]).catch((e) => e);
    expect(r.code).toBe(1);
    expect(JSON.parse(r.stdout)[0]).toMatchObject({ rule: 'while-never-stops', severity: 'error' });
  }, 30000);
});

describe('lf test', () => {
  it('exits 0 when everything passes and writes JUnit', async () => {
    const proj = await write({ 'a.test.lfp': passing() });
    const c = capture();
    const xml = join(dir, 'out.xml');
    expect(await main(['test', proj, '--junit', xml], c.io)).toBe(0);
    expect(c.out.join('')).toContain('PASS a.test.lfp');
    expect(await readFile(xml, 'utf8')).toContain('<testcase name="one" classname="a.test.lfp"');
  });

  it('exits 1 and names the failed check', async () => {
    const proj = await write({ 'a.test.lfp': passing(), 'b.test.lfp': failing() });
    const c = capture();
    expect(await main(['test', proj], c.io)).toBe(1);
    const out = c.out.join('');
    expect(out).toContain('FAIL b.test.lfp');
    expect(out).toContain('failed: drift: actual 1.5, expected 1, tolerance 0.1');
    expect(out).toContain('2 test programs: 1 passed, 1 failed, 0 errored.');
  });

  it('exits 1 when the project has no test programs', async () => {
    const proj = await write({ 'x.lfp': new ProgramBuilder('X').doc });
    const c = capture();
    expect(await main(['test', proj], c.io)).toBe(1);
    expect(c.err.join('')).toContain('No *.test.lfp');
  });
});

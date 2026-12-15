import fs from 'node:fs';
import os from 'node:os';
import path, { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serializeProgram } from '../shared/model/schema';
import { newClass, serializeClass } from '../shared/model/classdoc';
import type { EngineEvent, EngineRequest } from '../engine/contracts';
import { NodeRegistry } from '../engine/registry';
import { createEngineServer } from '../engine/server';
import { registerAll } from '../engine/nodes';
import { ProgramBuilder } from '../engine/test-fixtures';
import type { ProgramDoc, ProjectDoc } from '../shared/model/types';
import { projectPrograms, projectTools } from './project-tools';
import { makeDocResolver } from './run-docs';

/** A path in the project folder, as main's path.resolve gives it on this platform ('D:\\w\\x' on Windows). */
const w = (name: string) => resolve('/w', name);

const reg = new NodeRegistry();
registerAll(reg);

const project: ProjectDoc = { format: 'labflow.project', version: 1, name: 'P', programs: ['main.lfp', 'add.test.lfp', 'bad.test.lfp'], instruments: [] };

/** The real engine server in process, recording what main sent it. */
function inProcessEngine() {
  const listeners = new Set<(e: EngineEvent) => void>();
  const requests: EngineRequest[] = [];
  const server = createEngineServer((e) => { for (const l of [...listeners]) l(e); }, { registry: reg });
  return {
    requests,
    request: (r: EngineRequest) => { requests.push(r); server.handle(r); },
    on: (cb: (e: EngineEvent) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
}

function tools(disk: Record<string, ProgramDoc>, open: Record<string, ProgramDoc> = {}, engine = inProcessEngine()) {
  return projectTools({ project: () => ({ doc: project, path: w('p.lfproj') }), registry: reg,
    resolver: () => makeDocResolver(new Map(Object.entries(open)), (p) => disk[p]) }, engine);
}

const passing = new ProgramBuilder('add test').const('a', { k: 'f64' }, 2).const('b', { k: 'f64' }, 3).const('want', { k: 'f64' }, 5)
  .node('add', 'num.add').node('chk', 'test.equal', { name: '2 + 3' })
  .wire('a.value', 'add.a').wire('b.value', 'add.b').wire('add.value', 'chk.actual').wire('want.value', 'chk.expected').doc;
const failing = new ProgramBuilder('bad test').const('a', { k: 'f64' }, 1).const('want', { k: 'f64' }, 2).node('chk', 'test.equal', { name: 'one is two' })
  .wire('a.value', 'chk.actual').wire('want.value', 'chk.expected').doc;

describe('project tools (I16)', () => {
  it('lists the test programs and runs them; an open unsaved doc wins over the disk', async () => {
    const t = tools({ [w('add.test.lfp')]: failing, [w('bad.test.lfp')]: failing, [w('main.lfp')]: new ProgramBuilder('M').doc }, { [w('add.test.lfp')]: passing });
    expect(t.testPrograms()).toEqual(['add.test.lfp', 'bad.test.lfp']);
    const report = await t.runTests();
    expect(report.programs.map((p) => [p.path, p.status])).toEqual([['add.test.lfp', 'pass'], ['bad.test.lfp', 'fail']]);
    const one = await t.runTests('bad');
    expect(one.programs.map((p) => p.path)).toEqual(['bad.test.lfp']);
  });

  it('analyzes every program of the project', () => {
    const loop = new ProgramBuilder('M').struct('L', 'loop.while', {}, [(f) => f.const('t', { k: 'bool' }, false).wire('t.value', '@out.stop')]).doc;
    const findings = tools({ [w('main.lfp')]: loop, [w('add.test.lfp')]: passing, [w('bad.test.lfp')]: failing }).analyze();
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => typeof f.message === 'string' && f.program)).toBe(true);
  });
});

describe('Run Tests runs in the engine process', () => {
  it('sends one runTests request with the docs and returns the engine\'s report', async () => {
    const engine = inProcessEngine();
    const t = tools({ [w('add.test.lfp')]: passing, [w('bad.test.lfp')]: failing, [w('main.lfp')]: new ProgramBuilder('M').doc }, {}, engine);
    const report = await t.runTests();
    expect(engine.requests.map((r) => r.t)).toEqual(['runTests']);
    expect(Object.keys((engine.requests[0] as Extract<EngineRequest, { t: 'runTests' }>).docs).sort()).toEqual([w('add.test.lfp'), w('bad.test.lfp')]);
    expect(report.programs.map((p) => p.status)).toEqual(['pass', 'fail']);
  });

  it('Stop aborts the running test and skips the rest', async () => {
    const forever = new ProgramBuilder('loop test')
      .struct('L', 'loop.while', {}, [(f) => f.const('f', { k: 'bool' }, false).node('w', 'time.wait', {}).const('ms', { k: 'f64' }, 5)
        .wire('ms.value', 'w.ms').wire('f.value', '@out.stop')]).doc;
    const engine = inProcessEngine();
    const t = tools({ [w('add.test.lfp')]: forever, [w('bad.test.lfp')]: failing, [w('main.lfp')]: new ProgramBuilder('M').doc }, {}, engine);
    const p = t.runTests();
    await new Promise((r) => setTimeout(r, 50));
    t.abortTests();
    const report = await p;
    expect(engine.requests.map((r) => r.t)).toEqual(['runTests', 'abortTests']);
    expect(report.programs.map((x) => [x.status, x.error])).toEqual([['error', 'The tests were stopped.'], ['error', 'The tests were stopped.']]);
  });
});

describe('Analyze Project with a class in the project', () => {
  const EXAMPLES = path.join(__dirname, '..', '..', 'examples');

  /** The sensor-classes example as a project: its program, its two classes, and a class with one method. */
  function classProject() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-analyze-class-'));
    fs.copyFileSync(path.join(EXAMPLES, 'sensor-classes.lfp'), path.join(dir, 'sensor-classes.lfp'));
    fs.cpSync(path.join(EXAMPLES, 'sensor-classes'), path.join(dir, 'sensor-classes'), { recursive: true });
    const loop = new ProgramBuilder('Read').struct('L', 'loop.while', {}, [(f) => f.const('t', { k: 'bool' }, false).wire('t.value', '@out.stop')]).doc;
    fs.mkdirSync(path.join(dir, 'Meter'));
    fs.writeFileSync(path.join(dir, 'Meter', 'Read.lfp'), serializeProgram(loop));
    fs.writeFileSync(path.join(dir, 'Meter.lfclass'), serializeClass({ ...newClass('Meter'), methods: [{ name: 'Read', path: 'Meter/Read.lfp', dynamic: false, scope: 'public' }] }));
    // A class with no methods yet, as File > New Class makes it.
    fs.writeFileSync(path.join(dir, 'Empty.lfclass'), serializeClass(newClass('Empty')));
    const doc: ProjectDoc = { format: 'labflow.project', version: 1, name: 'Sensors', instruments: [],
      programs: ['sensor-classes.lfp', 'sensor-classes/Sensor.lfclass', 'sensor-classes/Thermocouple.lfclass', 'Meter.lfclass', 'Empty.lfclass'] };
    return { dir, project: { doc, path: path.join(dir, 'Sensors.lfproj') } };
  }

  it('lists programs and class methods, never a class file as a program', () => {
    const { project } = classProject();
    expect(projectPrograms(project, makeDocResolver(new Map())).map((p) => p.listed)).toEqual(['sensor-classes.lfp', 'Meter/Read.lfp']);
  });

  it('analyzes without crashing and reports findings in the method program', () => {
    const { project } = classProject();
    const t = projectTools({ project: () => project, registry: reg, resolver: () => makeDocResolver(new Map()) }, inProcessEngine());
    const findings = t.analyze();
    expect(findings.every((f) => f.program === 'sensor-classes.lfp' || f.program === 'Meter/Read.lfp')).toBe(true);
    expect(findings.some((f) => f.program === 'Meter/Read.lfp')).toBe(true);
  });
});

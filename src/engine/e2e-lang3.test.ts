// End-to-end programs for Tasks 40 and 76, run through the real engine server with the real catalog
// (hostDeps): program, class and library files are written as they are saved, read back through their
// parsers, and sent in a run request the way main sends them.
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { newMethodProgram, parseClass, serializeClass, type ClassDoc } from '../shared/model/classdoc';
import { parseProgram, serializeProgram } from '../shared/model/schema';
import type { DiagramNode, PanelItem, ProgramDoc, Wire } from '../shared/model/types';
import type { DataType } from '../shared/types/datatype';
import type { EngineEvent, EngineRequest } from './contracts';
import { hostDeps } from './host-deps';
import { buildPackedLib } from './packlib';
import { createEngineServer } from './server';
import { within } from './test-fixtures';

const deps = hostDeps();

const F64: DataType = { k: 'f64' };
const STR: DataType = { k: 'string' };

const item = (id: string, role: 'control' | 'indicator', type: DataType, value: unknown): PanelItem =>
  ({ id, kind: type.k === 'string' ? 'text' : 'numeric', role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props: {} });
const node = (id: string, kind: string, config: Record<string, unknown> = {}, x = 0): DiagramNode => ({ id, kind, x, y: 0, config });
const term = (id: string): DiagramNode => node(id, 'terminal', { item: id });
const konst = (id: string, type: DataType, value: unknown): DiagramNode => node(id, 'const', { type, value });
let seq = 0;
const wire = (from: string, to: string): Wire => {
  const s = (x: string) => ({ node: x.slice(0, x.indexOf('.')), port: x.slice(x.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: s(from), to: s(to) };
};
function program(name: string, items: PanelItem[], nodes: DiagramNode[], wires: Wire[], inputs: string[] = [], outputs: string[] = []): ProgramDoc {
  const doc: ProgramDoc = { format: 'labflow.program', version: 1, id: `e2e-${name}`, name, description: '', panel: { width: 400, height: 300, items },
    diagram: { nodes, wires, notes: [] }, connector: { inputs, outputs }, icon: { text: name.slice(0, 3), glyph: 'none' } };
  const r = parseProgram(serializeProgram(doc));
  if (!r.ok) throw new Error(`${name}: ${r.error}`);
  return r.doc;
}
function classFile(doc: ClassDoc): ClassDoc {
  const r = parseClass(serializeClass(doc));
  if (!r.ok) throw new Error(r.error);
  return r.doc;
}

async function runOnServer(root: string, docs: Record<string, unknown>): Promise<Extract<EngineEvent, { t: 'finished' }>> {
  let done: ((e: Extract<EngineEvent, { t: 'finished' }>) => void) | undefined;
  const p = new Promise<Extract<EngineEvent, { t: 'finished' }>>((r) => (done = r));
  const s = createEngineServer((e) => {
    if (e.t === 'finished') done!(e);
  }, { ...deps, flushMs: 1 });
  const req: EngineRequest = { t: 'run', runId: `e2e3-${++seq}`, root, docs: docs as Record<string, ProgramDoc>, controls: {}, aliases: {} };
  s.handle(req);
  return within(5000, p);
}

// ---- Dynamic dispatch over a parent and a child class ---------------------------

describe('e2e (lang3 a): sensors with a dynamic read method', () => {
  // Sensor.read gives offset; Thermocouple (a Sensor) overrides read as offset + gain * 25.
  const D = '/bench/classes';
  const sensor = classFile({ format: 'labflow.class', version: 1, name: 'Sensor', parent: null,
    fields: [{ name: 'offset', type: F64, private: false }, { name: 'tag', type: STR, private: false }],
    methods: [{ name: 'read', path: 'sensor-read.lfp', dynamic: true, scope: 'public' }] });
  const tc = classFile({ format: 'labflow.class', version: 1, name: 'Thermocouple', parent: 'Sensor.lfclass',
    fields: [{ name: 'gain', type: F64, private: true }],
    methods: [{ name: 'read', path: 'tc-read.lfp', dynamic: true, scope: 'public' }, { name: 'calibrate', path: 'tc-cal.lfp', dynamic: false, scope: 'public' }] });

  const reading = item('reading', 'indicator', F64, 0);
  const sensorRead = newMethodProgram(`${D}/Sensor.lfclass`, 'Sensor', 'read', { inputs: [], outputs: [reading] });
  sensorRead.diagram.nodes.push(node('get', 'obj.get', { field: 'offset' }));
  sensorRead.diagram.wires.push(wire('obj.value', 'get.object'), wire('get.value', 'reading.value'));
  const tcRead = newMethodProgram(`${D}/Thermocouple.lfclass`, 'Thermocouple', 'read', { inputs: [], outputs: [reading] });
  tcRead.diagram.nodes.push(node('off', 'obj.get', { field: 'offset' }), node('gain', 'obj.get', { field: 'gain' }), konst('t', F64, 25),
    node('mul', 'num.mul'), node('add', 'num.add'));
  tcRead.diagram.wires.push(wire('obj.value', 'off.object'), wire('obj.value', 'gain.object'), wire('gain.value', 'mul.a'), wire('t.value', 'mul.b'),
    wire('off.value', 'add.a'), wire('mul.value', 'add.b'), wire('add.value', 'reading.value'));
  const tcCal = newMethodProgram(`${D}/Thermocouple.lfclass`, 'Thermocouple', 'calibrate', { inputs: [item('g', 'control', F64, 0)], outputs: [] });
  tcCal.diagram.nodes.push(node('set', 'obj.set', { field: 'gain' }));
  tcCal.diagram.wires = [wire('obj.value', 'set.object'), wire('g.value', 'set.value'), wire('set.object', 'objOut.value')];

  // Reads through a Sensor-typed subprogram input, so both objects arrive as "a Sensor".
  const readAny = program('readAny', [item('s', 'control', { k: 'object', class: `${D}/Sensor.lfclass` }, null), item('v', 'indicator', F64, 0)],
    [term('s'), node('call', 'obj.call', { class: 'classes/Sensor.lfclass', method: 'read' }), term('v')],
    [wire('s.value', 'call.in:obj'), wire('call.out:reading', 'v.value')], ['s'], ['v']);

  const main = program('main', [item('plain', 'indicator', F64, 0), item('thermo', 'indicator', F64, 0)], [
    node('s', 'obj.new', { class: 'classes/Sensor.lfclass' }), konst('o1', F64, 0.5), node('so', 'obj.set', { field: 'offset' }),
    node('t', 'obj.new', { class: 'classes/Thermocouple.lfclass' }), konst('o2', F64, 1), node('to', 'obj.set', { field: 'offset' }),
    konst('g', F64, 0.04), node('cal', 'obj.call', { class: 'classes/Thermocouple.lfclass', method: 'calibrate' }),
    node('r1', 'sub', { path: 'read-any.lfp' }), node('r2', 'sub', { path: 'read-any.lfp' }), term('plain'), term('thermo'),
  ], [
    wire('s.object', 'so.object'), wire('o1.value', 'so.value'), wire('so.object', 'r1.in:s'), wire('r1.out:v', 'plain.value'),
    wire('t.object', 'to.object'), wire('o2.value', 'to.value'), wire('to.object', 'cal.in:obj'), wire('g.value', 'cal.in:g'),
    wire('cal.out:objOut', 'r2.in:s'), wire('r2.out:v', 'thermo.value'),
  ]);

  it('one call site runs Sensor.read for a sensor and the Thermocouple override for a thermocouple', async () => {
    const f = await runOnServer('/bench/main.lfp', {
      '/bench/main.lfp': main, '/bench/read-any.lfp': readAny,
      [`${D}/Sensor.lfclass`]: sensor, [`${D}/Thermocouple.lfclass`]: tc,
      [`${D}/sensor-read.lfp`]: program('Sensor.read', sensorRead.panel.items, sensorRead.diagram.nodes, sensorRead.diagram.wires, sensorRead.connector.inputs, sensorRead.connector.outputs),
      [`${D}/tc-read.lfp`]: program('Thermocouple.read', tcRead.panel.items, tcRead.diagram.nodes, tcRead.diagram.wires, tcRead.connector.inputs, tcRead.connector.outputs),
      [`${D}/tc-cal.lfp`]: program('Thermocouple.calibrate', tcCal.panel.items, tcCal.diagram.nodes, tcCal.diagram.wires, tcCal.connector.inputs, tcCal.connector.outputs),
    });
    expect(f.result.error).toBeUndefined();
    expect(f.result.status).toBe('ok');
    expect(f.indicators['/bench/main.lfp'].plain).toBe(0.5);
    expect(f.indicators['/bench/main.lfp'].thermo).toBeCloseTo(2, 12);
  });
});

// ---- A program calling into a packed library on disk ------------------------------

describe('e2e (lang3 b): calling a packed library', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lf-packlib-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // Library source: c-to-f (x * 1.8 + 32) through a private helper, plus a For loop average.
  const src: Record<string, ProgramDoc> = {
    '/libsrc/scale.lfp': program('scale', [item('x', 'control', F64, 0), item('k', 'control', F64, 1), item('y', 'indicator', F64, 0)],
      [term('x'), term('k'), node('m', 'num.mul'), term('y')], [wire('x.value', 'm.a'), wire('k.value', 'm.b'), wire('m.value', 'y.value')], ['x', 'k'], ['y']),
    '/libsrc/c-to-f.lfp': program('CtoF', [item('c', 'control', F64, 0), item('f', 'indicator', F64, 0)],
      [term('c'), konst('k', F64, 1.8), node('sc', 'sub', { path: 'scale.lfp' }), konst('o', F64, 32), node('add', 'num.add'), term('f')],
      [wire('c.value', 'sc.in:x'), wire('k.value', 'sc.in:k'), wire('sc.out:y', 'add.a'), wire('o.value', 'add.b'), wire('add.value', 'f.value')], ['c'], ['f']),
  };

  it('a program calls an exported program of a .lfpack-lib file and gets its result', async () => {
    mkdirSync(join(dir, 'libs'));
    const bytes = buildPackedLib({ name: 'Units', libraryVersion: '1.0.0', root: '/libsrc', programs: ['/libsrc/c-to-f.lfp'] }, (p) => src[p], deps.registry);
    writeFileSync(join(dir, 'libs', 'units.lfpack-lib'), bytes);
    const main = program('main', [item('f', 'indicator', F64, 0)],
      [konst('c', F64, 100), node('conv', 'sub', { path: 'libs/units.lfpack-lib/c-to-f.lfp' }), term('f')],
      [wire('c.value', 'conv.in:c'), wire('conv.out:f', 'f.value')]);
    const root = join(dir, 'main.lfp');
    const f = await runOnServer(root, { [root]: main });
    expect(f.result.error).toBeUndefined();
    expect(f.indicators[root].f).toBeCloseTo(212, 12);
  });
});

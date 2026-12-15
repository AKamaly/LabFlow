// Panel references, property and action nodes, shared values. Real programs through the real compiler,
// scheduler and catalog; the engine server where the window side matters.
import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../shared/model/schema';
import type { GlobalsDoc } from '../../shared/model/globals';
import type { Diagram, DiagramNode, Frame, PanelItem, ProgramDoc, Wire } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { compile } from '../compile';
import type { EngineEvent, RunEvent } from '../contracts';
import { hostDeps } from '../host-deps';
import { run } from '../scheduler';
import { createEngineServer } from '../server';
import { memIO, type MemIO } from '../test-fixtures';
import { TONE_TYPE } from './panelref';

const reg = hostDeps().registry;
const F64: DataType = { k: 'f64' };
const BOOL: DataType = { k: 'bool' };
const STR: DataType = { k: 'string' };

const item = (id: string, role: 'control' | 'indicator', kind: PanelItem['kind'], type: DataType, value: unknown,
  props: Record<string, unknown> = {}): PanelItem => ({ id, kind, role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props });
const node = (id: string, kind: string, config: Record<string, unknown> = {}, x = 0, y = 0, frames?: Frame[]): DiagramNode =>
  (frames ? { id, kind, x, y, config, frames } : { id, kind, x, y, config });
const term = (itemId: string, x = 0, y = 0): DiagramNode => node(itemId, 'terminal', { item: itemId }, x, y);
const konst = (id: string, type: DataType, value: unknown): DiagramNode => node(id, 'const', { type, value });
let seq = 0;
function wire(from: string, to: string): Wire {
  const split = (s: string) => ({ node: s.slice(0, s.indexOf('.')), port: s.slice(s.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: split(from), to: split(to) };
}
const diagram = (nodes: DiagramNode[], wires: Wire[]): Diagram => ({ nodes, wires, notes: [] });

function program(name: string, items: PanelItem[], d: Diagram, connector = { inputs: [] as string[], outputs: [] as string[] }): ProgramDoc {
  const doc: ProgramDoc = { format: 'labflow.program', version: 1, id: `pr-${name}`, name, description: '',
    panel: { width: 640, height: 480, items }, diagram: d, connector, icon: { text: 'P', glyph: 'none' } };
  const parsed = parseProgram(JSON.stringify(doc));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.doc;
}
const at = (doc: ProgramDoc) => `/pr/${doc.name}.lfp`;

function build(root: ProgramDoc, others: ProgramDoc[] = [], globals: Record<string, GlobalsDoc> = {}) {
  const docs = Object.fromEntries([root, ...others].map((d) => [at(d), d]));
  return compile(at(root), (p) => docs[p], reg, { globals: (p) => globals[p] });
}

async function runIt(root: ProgramDoc, others: ProgramDoc[] = [], globals: Record<string, GlobalsDoc> = {}, io: MemIO = memIO()) {
  const c = build(root, others, globals);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const result = await run(c.graph, io, `pr-${++seq}`).done;
  return { result, io, props: io.events.filter((e): e is Extract<RunEvent, { t: 'panelProp' }> => e.t === 'panelProp') };
}

/** A sequence: frame 0 runs `first`, frame 1 runs `then` and hands `out` to the indicator `result`. */
function writeThenRead(name: string, items: PanelItem[], first: { nodes: DiagramNode[]; wires: Wire[] }, then: { nodes: DiagramNode[]; wires: Wire[] }) {
  return program(name, [...items, item('result', 'indicator', 'numeric', F64, 0)], diagram([
    node('S', 'sequence', { tunnels: [{ id: 'out', dir: 'out', mode: 'value' }] }, 0, 0, [
      { id: 'f0', diagram: diagram(first.nodes, first.wires) },
      { id: 'f1', diagram: diagram(then.nodes, then.wires) },
    ]),
    term('result', 200, 0),
  ], [wire('S.tun:out', 'result.value')]));
}

describe('panel references', () => {
  it('panel.write to a control is read back by panel.read in the same run', async () => {
    const doc = writeThenRead('WriteRead', [item('knob', 'control', 'numeric', F64, 1)],
      { nodes: [konst('seven', F64, 7), node('wr', 'panel.write', { item: 'knob' })], wires: [wire('seven.value', 'wr.value')] },
      { nodes: [node('rd', 'panel.read', { item: 'knob' })], wires: [wire('rd.value', '@out.tun:out')] });
    // Directly on the scheduler (the panel runtime keeps the write itself).
    const { result, io } = await runIt(doc);
    expect(result.status).toBe('ok');
    expect(io.indicator('result')).toBe(7);
    expect(io.events).toContainEqual(expect.objectContaining({ t: 'indicator', itemId: 'knob', value: 7 }));

    // Through the engine server: the write lands in the run's control values, as a user change would.
    const events: EngineEvent[] = [];
    const server = createEngineServer((e) => events.push(e), { registry: reg, flushMs: 1 });
    server.handle({ t: 'run', runId: 'wr-1', root: at(doc), docs: { [at(doc)]: doc }, controls: {}, aliases: {} });
    await new Promise((r) => setTimeout(r, 30));
    expect(events.find((e) => e.t === 'finished')).toMatchObject({ result: { status: 'ok' }, indicators: { [at(doc)]: { result: 7 } } });
    expect(events).toContainEqual(expect.objectContaining({ t: 'indicator', itemId: 'knob', value: 7 }));
  });

  it('panel.read of an indicator gives the last value written to it', async () => {
    const doc = writeThenRead('ReadInd', [item('shown', 'indicator', 'numeric', F64, 0)],
      { nodes: [konst('v', F64, 3.5), term('shown')], wires: [wire('v.value', 'shown.value')] },
      { nodes: [node('rd', 'panel.read', { item: 'shown' })], wires: [wire('rd.value', '@out.tun:out')] });
    const io = memIO();
    io.readIndicator = (_p, _c, id) => io.indicator(id);
    const { io: done } = await runIt(doc, [], {}, io);
    expect(done.indicator('result')).toBe(3.5);
  });

  it('setting disabled emits one panelProp event', async () => {
    const doc = program('Disable', [item('knob', 'control', 'numeric', F64, 0)], diagram([
      konst('yes', BOOL, true), node('pp', 'panel.prop', { item: 'knob', props: [{ name: 'disabled', dir: 'set' }] }),
    ], [wire('yes.value', 'pp.disabled')]));
    const { result, props } = await runIt(doc);
    expect(result.status).toBe('ok');
    expect(props).toEqual([{ t: 'panelProp', program: at(doc), callPath: '', itemId: 'knob', prop: 'disabled', value: true }]);
  });

  it('a property node sets an indicator\'s visibility and a control\'s value, and reads them back', async () => {
    const doc = program('Props', [item('lamp', 'indicator', 'led', BOOL, false), item('knob', 'control', 'numeric', F64, 0),
      item('vis', 'indicator', 'led', BOOL, true), item('result', 'indicator', 'numeric', F64, 0)], diagram([
      konst('no', BOOL, false), konst('nine', F64, 9),
      node('hide', 'panel.prop', { item: 'lamp', props: [{ name: 'visible', dir: 'set' }, { name: 'visible', dir: 'get' }] }),
      node('set', 'panel.prop', { item: 'knob', props: [{ name: 'value', dir: 'set' }, { name: 'value', dir: 'get' }] }),
      term('vis'), term('result'),
    ], [wire('no.value', 'hide.visible'), wire('nine.value', 'set.value'), wire('hide.visible', 'vis.value'), wire('set.value', 'result.value')]));
    const { result, io, props } = await runIt(doc);
    expect(result.status).toBe('ok');
    expect(props).toEqual([expect.objectContaining({ itemId: 'lamp', prop: 'visible', value: false })]);
    expect(io.indicator('vis')).toBe(false);
    expect(io.indicator('result')).toBe(9);
    expect(io.events).toContainEqual(expect.objectContaining({ t: 'indicator', itemId: 'knob', value: 9 }));
  });

  it('tone accepts only the five names', async () => {
    const withTone = (type: DataType, value: unknown) => program(`Tone${++seq}`, [item('lamp', 'indicator', 'led', BOOL, false)], diagram([
      konst('t', type, value), node('pp', 'panel.prop', { item: 'lamp', props: [{ name: 'tone', dir: 'set' }] }),
    ], [wire('t.value', 'pp.tone')]));
    const red = build(withTone({ k: 'enum', items: ['default', 'ok', 'warn', 'bad', 'red'] }, 4));
    expect(red.ok).toBe(false);
    expect(build(withTone(STR, 'red')).ok).toBe(false);
    const { props } = await runIt(withTone(TONE_TYPE, 3));
    expect(props).toEqual([expect.objectContaining({ prop: 'tone', value: 'bad' })]);
  });

  it('a property the item kind does not have is a compile error', () => {
    const doc = program('NoMin', [item('lamp', 'indicator', 'led', BOOL, false)], diagram([
      node('pp', 'panel.prop', { item: 'lamp', props: [{ name: 'min', dir: 'get' }] }),
    ], []));
    const c = build(doc);
    expect(!c.ok && c.errors[0].message).toContain('lamp (a led) has no min property.');
    const ghost = program('Ghost', [], diagram([node('rd', 'panel.read', { item: 'nope' })], []));
    expect(!build(ghost).ok && (build(ghost) as { errors: { message: string }[] }).errors[0].message).toContain('there is no panel item "nope"');
  });

  it('prog.prop reads the title and sets the panel size; state is read only', async () => {
    const doc = program('Prog', [item('title', 'indicator', 'text', STR, '')], diagram([
      konst('w', { k: 'i32' }, 900), node('pp', 'prog.prop', { props: [{ name: 'title', dir: 'get' }, { name: 'panelWidth', dir: 'set' }] }), term('title'),
    ], [wire('w.value', 'pp.panelWidth'), wire('pp.title', 'title.value')]));
    const { io, props } = await runIt(doc);
    expect(io.indicator('title')).toBe('Prog');
    expect(props).toEqual([expect.objectContaining({ itemId: 'panel', prop: 'panelWidth', value: 900 })]);
    const bad = program('ProgBad', [], diagram([node('pp', 'prog.prop', { props: [{ name: 'state', dir: 'set' }] })], []));
    expect(build(bad).ok).toBe(false);
  });

  it('panel.action resets to default, and Save Image fails plainly without a window', async () => {
    const doc = program('Act', [item('knob', 'control', 'numeric', F64, 4), item('err', 'indicator', 'errorBox', { k: 'error' }, null)], diagram([
      node('reset', 'panel.action', { item: 'knob', action: 'resetToDefault' }),
      konst('p', { k: 'path' }, 'shot.png'), node('img', 'panel.action', { item: 'knob', action: 'exportImage' }), term('err'),
    ], [wire('p.value', 'img.path'), wire('img.errOut', 'err.value')]));
    const { result, io } = await runIt(doc);
    expect(result.status).toBe('ok');
    expect(io.events).toContainEqual(expect.objectContaining({ t: 'indicator', itemId: 'knob', value: 4 }));
    expect(io.indicator('err')).toMatchObject({ status: true });
  });

  it('exportImage asks the window through the server and waits for its answer', async () => {
    const doc = program('Shot', [item('knob', 'control', 'numeric', F64, 0)], diagram([
      konst('p', { k: 'path' }, '/tmp/x.png'), node('img', 'panel.action', { item: 'knob', action: 'exportImage' }),
    ], [wire('p.value', 'img.path')]));
    const events: EngineEvent[] = [];
    const server = createEngineServer((e) => {
      events.push(e);
      if (e.t === 'panelAction' && e.reqId) server.handle({ t: 'panelActionResult', runId: e.runId, reqId: e.reqId, ok: true });
    }, { registry: reg, flushMs: 1 });
    server.handle({ t: 'run', runId: 'shot-1', root: at(doc), docs: { [at(doc)]: doc }, controls: {}, aliases: {} });
    await new Promise((r) => setTimeout(r, 30));
    expect(events).toContainEqual(expect.objectContaining({ t: 'panelAction', action: 'exportImage', itemId: 'knob', path: '/tmp/x.png' }));
    expect(events.find((e) => e.t === 'finished')).toMatchObject({ result: { status: 'ok' } });
  });
});

describe('shared values', () => {
  const globals: GlobalsDoc = { format: 'labflow.globals', version: 1, values: [{ name: 'limit', type: F64, value: 5 }] };
  const file = { '/pr/shared.lfglobals': globals };
  const writer = program('Writer', [item('v', 'control', 'numeric', F64, 0)], diagram([
    term('v'), node('gw', 'global.write', { file: 'shared.lfglobals', name: 'limit' }),
  ], [wire('v.value', 'gw.value')]), { inputs: ['v'], outputs: [] });
  const reader = program('Reader', [item('out', 'indicator', 'numeric', F64, 0)], diagram([
    node('gr', 'global.read', { file: 'shared.lfglobals', name: 'limit' }), term('out'),
  ], [wire('gr.value', 'out.value')]), { inputs: [], outputs: ['out'] });

  it('global.write in one subprogram is seen by global.read in another', async () => {
    const root = program('Main', [item('before', 'indicator', 'numeric', F64, 0), item('after', 'indicator', 'numeric', F64, 0)], diagram([
      node('S', 'sequence', { tunnels: [{ id: 'a', dir: 'out', mode: 'value' }, { id: 'b', dir: 'out', mode: 'value' }] }, 0, 0, [
        { id: 'f0', diagram: diagram([node('r0', 'sub', { path: 'Reader.lfp' })], [wire('r0.out:out', '@out.tun:a')]) },
        { id: 'f1', diagram: diagram([konst('nine', F64, 9), node('w', 'sub', { path: 'Writer.lfp' })], [wire('nine.value', 'w.in:v')]) },
        { id: 'f2', diagram: diagram([node('r1', 'sub', { path: 'Reader.lfp' })], [wire('r1.out:out', '@out.tun:b')]) },
      ]),
      term('before'), term('after'),
    ], [wire('S.tun:a', 'before.value'), wire('S.tun:b', 'after.value')]));
    const { result, io } = await runIt(root, [writer, reader], file);
    expect(result.status).toBe('ok');
    expect(io.indicator('before')).toBe(5);
    expect(io.indicator('after')).toBe(9);
    // A new run starts again from the file.
    const again = await runIt(root, [writer, reader], file);
    expect(again.io.indicator('before')).toBe(5);
  });

  it('a missing file or name is a compile error', () => {
    expect(build(reader).ok).toBe(false);
    const other = { '/pr/shared.lfglobals': { ...globals, values: [] } };
    const c = build(reader, [], other);
    expect(!c.ok && c.errors[0].message).toContain('has no value named "limit"');
  });
});

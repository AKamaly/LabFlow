// Panel events for the event structure. Real programs (written as files, read back with parseProgram),
// compiled with the real node catalog and run by the real scheduler or the engine server. The UI event source is
// fake: tests dispatch the events the renderer would send.
import { describe, expect, it } from 'vitest';
import { parseProgram } from '../shared/model/schema';
import type { Diagram, DiagramNode, Frame, FrameEvent, PanelItem, ProgramDoc, Wire } from '../shared/model/types';
import type { DataType } from '../shared/types/datatype';
import { FakeClock } from './clock';
import { compile } from './compile';
import type { EngineEvent, RunResult } from './contracts';
import { hostDeps } from './host-deps';
import { run } from './scheduler';
import { createEngineServer } from './server';
import { memIO } from './test-fixtures';
import { handlesPanelClose, MIXED_OLD_NEW, registeredEvents, UiEventHub } from './ui-events';

const reg = hostDeps().registry;
const F64: DataType = { k: 'f64' };
const I32: DataType = { k: 'i32' };
const STR: DataType = { k: 'string' };
const BOOL: DataType = { k: 'bool' };

const item = (id: string, role: 'control' | 'indicator', kind: PanelItem['kind'], type: DataType, value: unknown,
  props: Record<string, unknown> = {}): PanelItem => ({ id, kind, role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props });
const node = (id: string, kind: string, config: Record<string, unknown> = {}, x = 0, y = 0, frames?: Frame[]): DiagramNode =>
  (frames ? { id, kind, x, y, config, frames } : { id, kind, x, y, config });
const term = (itemId: string, x = 0, y = 0): DiagramNode => node(itemId, 'terminal', { item: itemId }, x, y);
const konst = (id: string, type: DataType, value: unknown, x = 0, y = 0): DiagramNode => node(id, 'const', { type, value }, x, y);
let seq = 0;
function wire(from: string, to: string): Wire {
  const split = (s: string) => ({ node: s.slice(0, s.indexOf('.')), port: s.slice(s.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: split(from), to: split(to) };
}
const diagram = (nodes: DiagramNode[], wires: Wire[]): Diagram => ({ nodes, wires, notes: [] });
const frame = (id: string, events: FrameEvent[], d: Diagram, isTimeout = false): Frame =>
  (isTimeout ? { id, events, isTimeout: true, diagram: d } : { id, events, diagram: d });
const tun = (id: string, dir: 'in' | 'out', mode: 'value' | 'last' = 'value') => ({ id, dir, mode });

function program(name: string, items: PanelItem[], d: Diagram): ProgramDoc {
  const doc: ProgramDoc = { format: 'labflow.program', version: 1, id: `ev-${name}`, name, description: '',
    panel: { width: 800, height: 600, items }, diagram: d, connector: { inputs: [], outputs: [] }, icon: { text: 'E', glyph: 'none' } };
  const parsed = parseProgram(JSON.stringify(doc));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.doc;
}
const pathOf = (doc: ProgramDoc) => `/ev/${doc.name}.lfp`;
function compiled(doc: ProgramDoc) {
  const c = compile(pathOf(doc), (p) => (p === pathOf(doc) ? doc : undefined), reg);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  return c.graph;
}

/** Runs with the real scheduler and a fake UI event source (the hub the server would make). */
function start(doc: ProgramDoc, clock: FakeClock) {
  const graph = compiled(doc);
  const hub = new UiEventHub(graph);
  const io = memIO();
  io.ui = { ...io.ui, events: hub };
  let result: RunResult | undefined;
  const h = run(graph, io, `ev-${++seq}`, { clock });
  void h.done.then((r) => (result = r));
  const send = (itemId: string, type: string, extra: { old?: unknown; new?: unknown; key?: string } = {}) =>
    hub.dispatch({ program: pathOf(doc), callPath: '', itemId, type, ...extra });
  return { io, h, send, result: () => result };
}

/** While loop around an event structure. `frames` are the event frames; each writes `stop` (and maybe more) out. */
function eventLoop(name: string, items: PanelItem[], opts: {
  frames: Frame[]; tunnels?: ReturnType<typeof tun>[]; timeoutMs?: number; shifts?: { id: string; type: DataType }[];
  loopInner?: DiagramNode[]; loopWires?: Wire[]; outer?: DiagramNode[]; outerWires?: Wire[];
}): ProgramDoc {
  const inner: DiagramNode[] = [node('E', 'event', { tunnels: [tun('stop', 'out'), ...(opts.tunnels ?? [])] }, 10, 10, opts.frames)];
  const innerWires = [wire('E.tun:stop', '@out.stop')];
  if (opts.timeoutMs !== undefined) {
    inner.push(konst('tmo', I32, opts.timeoutMs));
    innerWires.push(wire('tmo.value', 'E.timeout'));
  }
  return program(name, items, diagram([
    node('L', 'loop.while', { tunnels: [], shifts: opts.shifts ?? [] }, 0, 0, [{ id: 'f0', diagram: diagram([...inner, ...(opts.loopInner ?? [])],
      [...innerWires, ...(opts.loopWires ?? [])]) }]),
    ...(opts.outer ?? []),
  ], opts.outerWires ?? []));
}

const stopFrame = (id: string, events: FrameEvent[], stop: boolean, isTimeout = false, extra: { nodes?: DiagramNode[]; wires?: Wire[] } = {}) =>
  frame(id, events, diagram([konst(`s${id}`, BOOL, stop), ...(extra.nodes ?? [])], [wire(`s${id}.value`, '@out.tun:stop'), ...(extra.wires ?? [])]), isTimeout);

describe('event structure: panel events', () => {
  it('two value changes queued during a busy frame both run, in order', async () => {
    // acc = acc * 10 + new, after a 50 ms wait in the frame. Order 1 then 2 gives 12.
    const doc = eventLoop('Queue', [item('knob', 'control', 'numeric', F64, 0), item('result', 'indicator', 'numeric', F64, 0)], {
      shifts: [{ id: 'acc', type: F64 }],
      tunnels: [tun('acc', 'in'), tun('acc2', 'out')],
      frames: [frame('f0', [{ source: 'knob', type: 'valueChange' }], diagram([
        konst('ms', F64, 50), node('wait', 'time.wait'), konst('ten', F64, 10), node('mul', 'num.mul'), node('add', 'num.add'), konst('no', BOOL, false),
      ], [
        wire('ms.value', 'wait.ms'), wire('@in.tun:acc', 'mul.a'), wire('ten.value', 'mul.b'), wire('mul.value', 'add.a'), wire('@in.new', 'add.b'),
        wire('add.value', '@out.tun:acc2'), wire('no.value', '@out.tun:stop'),
      ]))],
      loopInner: [konst('one', I32, 1), node('ge', 'cmp.ge'), node('or', 'bool.or')],
      loopWires: [wire('@in.sr:acc', 'E.tun:acc'), wire('E.tun:acc2', '@out.sr:acc'), wire('@in.i', 'ge.a'), wire('one.value', 'ge.b')],
      outer: [konst('zero', F64, 0), term('result', 200, 0)],
      outerWires: [wire('zero.value', 'L.sr:acc'), wire('L.sr:acc', 'result.value')],
    });
    // The stop comes from the frame (false), so stop after the second iteration with i >= 1 instead.
    const loop = doc.diagram.nodes[0].frames![0].diagram;
    loop.wires = loop.wires.filter((w) => !(w.to.node === '@out' && w.to.port === 'stop'));
    loop.wires.push(wire('E.tun:stop', 'or.a'), wire('ge.value', 'or.b'), wire('or.value', '@out.stop'));

    const clock = new FakeClock();
    const r = start(doc, clock);
    await clock.advance(0);
    expect(r.send('knob', 'valueChange', { old: 0, new: 1 })).toBe(1);
    await clock.advance(10);                // the first frame is now busy in its 50 ms wait
    r.send('knob', 'valueChange', { old: 1, new: 2 });
    await clock.advance(200);
    expect(await r.h.done).toMatchObject({ status: 'ok' });
    expect(r.io.indicator('result')).toBe(12);
  });

  it('timeout frame runs after 100 ms with no events (FakeClock)', async () => {
    const doc = eventLoop('Timeout', [item('knob', 'control', 'numeric', F64, 0), item('why', 'indicator', 'text', STR, '')], {
      timeoutMs: 100,
      tunnels: [tun('why', 'out')],
      frames: [
        stopFrame('f0', [{ source: 'knob', type: 'valueChange' }], false, false, { wires: [wire('@in.type', '@out.tun:why')] }),
        stopFrame('f1', [], true, true, { wires: [wire('@in.type', '@out.tun:why')] }),
      ],
    });
    const loop = doc.diagram.nodes[0];
    loop.config['tunnels'] = [tun('why', 'out', 'last')];
    loop.frames![0].diagram.wires.push(wire('E.tun:why', '@out.tun:why'));
    doc.diagram.nodes.push(term('why', 200, 0));
    doc.diagram.wires.push(wire('L.tun:why', 'why.value'));

    const clock = new FakeClock();
    const r = start(doc, clock);
    await clock.advance(99);
    expect(r.result()).toBeUndefined();
    await clock.advance(1);
    expect(await r.h.done).toMatchObject({ status: 'ok' });
    expect(r.io.indicator('why')).toBe('timeout');
  });

  it('old/new carry the previous and new value', async () => {
    const doc = eventLoop('OldNew', [item('knob', 'control', 'numeric', F64, 1), item('o', 'indicator', 'numeric', F64, 0),
      item('n', 'indicator', 'numeric', F64, 0), item('src', 'indicator', 'text', STR, '')], {
      tunnels: [tun('o', 'out'), tun('n', 'out'), tun('src', 'out')],
      frames: [stopFrame('f0', [{ source: 'knob', type: 'valueChange' }], true, false,
        { wires: [wire('@in.old', '@out.tun:o'), wire('@in.new', '@out.tun:n'), wire('@in.source', '@out.tun:src')] })],
    });
    const loop = doc.diagram.nodes[0];
    loop.config['tunnels'] = ['o', 'n', 'src'].map((id) => tun(id, 'out', 'last'));
    for (const id of ['o', 'n', 'src']) {
      loop.frames![0].diagram.wires.push(wire(`E.tun:${id}`, `@out.tun:${id}`));
      doc.diagram.nodes.push(term(id, 200, 0));
      doc.diagram.wires.push(wire(`L.tun:${id}`, `${id}.value`));
    }
    const clock = new FakeClock();
    const r = start(doc, clock);
    r.send('knob', 'valueChange', { old: 1, new: 5 });   // sent before the structure first runs: kept, not lost
    await clock.advance(0);
    expect(await r.h.done).toMatchObject({ status: 'ok' });
    expect(r.io.indicator('o')).toBe(1);
    expect(r.io.indicator('n')).toBe(5);
    expect(r.io.indicator('src')).toBe('knob');
  });

  it('mixed-type sources using new are a compile error', () => {
    const make = (useNew: boolean) => eventLoop(`Mixed${useNew}`, [item('knob', 'control', 'numeric', F64, 0),
      item('name', 'control', 'text', STR, ''), item('n', 'indicator', 'numeric', F64, 0)], {
      tunnels: useNew ? [tun('n', 'out')] : [],
      frames: [stopFrame('f0', [{ source: 'knob', type: 'valueChange' }, { source: 'name', type: 'valueChange' }], true, false,
        useNew ? { wires: [wire('@in.new', '@out.tun:n')] } : {})],
    });
    const bad = make(true);
    const c = compile(pathOf(bad), () => bad, reg);
    expect(c.ok).toBe(false);
    expect(!c.ok && c.errors.map((e) => e.message)).toContain(MIXED_OLD_NEW);
    const good = make(false);
    expect(compile(pathOf(good), () => good, reg).ok).toBe(true);
  });

  it('panelClose handled keeps the run alive until the loop stops', async () => {
    const doc = eventLoop('Close', [], {
      timeoutMs: 100,
      frames: [stopFrame('f0', [{ source: 'panel', type: 'panelClose' }], true), stopFrame('f1', [], false, true)],
    });
    const clock = new FakeClock();
    const events: EngineEvent[] = [];
    const server = createEngineServer((e) => events.push(e), { registry: reg, clock, flushMs: 1 });
    server.handle({ t: 'run', runId: 'close-1', root: pathOf(doc), docs: { [pathOf(doc)]: doc }, controls: {}, aliases: {} });
    const started = events.find((e) => e.t === 'started');
    expect(started).toMatchObject({ registered: [{ itemId: 'panel', type: 'panelClose' }] });
    expect(handlesPanelClose(started?.t === 'started' ? started.registered : [])).toBe(true);
    await clock.advance(1000);                 // ten timeouts: the window was not closed, the run goes on
    expect(events.some((e) => e.t === 'finished')).toBe(false);
    server.handle({ t: 'uiEvent', runId: 'close-1', program: pathOf(doc), callPath: '', itemId: 'panel', type: 'panelClose' });
    await clock.advance(0);
    await new Promise((r) => setTimeout(r, 20));
    expect(events.find((e) => e.t === 'finished')).toMatchObject({ result: { status: 'ok' } });
  });

  it('a While loop handles a button click and a timeout (engine server, latch fires once per press)', async () => {
    // Timeout every 50 ms adds 1 to a count; the latch button `quit` stops the loop.
    const doc = eventLoop('Click', [item('quit', 'control', 'button', BOOL, false, { mechanical: 'latch' }), item('count', 'indicator', 'numeric', F64, 0)], {
      timeoutMs: 50,
      shifts: [{ id: 'n', type: F64 }],
      tunnels: [tun('n', 'in'), tun('n2', 'out')],
      frames: [
        stopFrame('f0', [{ source: 'quit', type: 'valueChange' }], true, false,
          { nodes: [term('quit')], wires: [wire('@in.tun:n', '@out.tun:n2')] }),
        stopFrame('f1', [], false, true, { nodes: [node('inc', 'num.inc')], wires: [wire('@in.tun:n', 'inc.x'), wire('inc.value', '@out.tun:n2')] }),
      ],
      loopWires: [wire('@in.sr:n', 'E.tun:n'), wire('E.tun:n2', '@out.sr:n')],
      outer: [konst('z', F64, 0), term('count', 200, 0)],
      outerWires: [wire('z.value', 'L.sr:n'), wire('L.sr:n', 'count.value')],
    });
    const clock = new FakeClock();
    const events: EngineEvent[] = [];
    const server = createEngineServer((e) => events.push(e), { registry: reg, clock, flushMs: 1 });
    const program = pathOf(doc);
    server.handle({ t: 'run', runId: 'click-1', root: program, docs: { [program]: doc }, controls: {}, aliases: {} });
    expect(events.find((e) => e.t === 'started')).toMatchObject({ registered: [{ itemId: 'quit', type: 'valueChange' }] });
    await clock.advance(200);                  // four timeouts
    // The renderer sends the press and its spring back; only the press is an event.
    server.handle({ t: 'uiEvent', runId: 'click-1', program, callPath: '', itemId: 'quit', type: 'valueChange', new: true });
    server.handle({ t: 'uiEvent', runId: 'click-1', program, callPath: '', itemId: 'quit', type: 'valueChange', new: false });
    await clock.advance(0);
    await new Promise((r) => setTimeout(r, 20));
    const fin = events.find((e) => e.t === 'finished');
    expect(fin).toMatchObject({ result: { status: 'ok' }, indicators: { [program]: { count: 4 } } });
  });

  it('a latch button press is one event; its spring back is none', () => {
    const doc = eventLoop('Latch', [item('go', 'control', 'button', BOOL, false, { mechanical: 'latch' })], {
      frames: [stopFrame('f0', [{ source: 'go', type: 'valueChange' }], true)],
    });
    const hub = new UiEventHub(compiled(doc));
    const send = (v: boolean) => hub.dispatch({ program: pathOf(doc), callPath: '', itemId: 'go', type: 'valueChange', new: v });
    expect(send(true)).toBe(1);
    expect(send(false)).toBe(0);
    expect(hub.dispatch({ program: pathOf(doc), callPath: '/sub', itemId: 'go', type: 'valueChange', new: true })).toBe(0);
  });

  it('checks panel events at compile time', () => {
    const items = [item('knob', 'control', 'numeric', F64, 0), item('lamp', 'indicator', 'led', BOOL, false)];
    const errs = (events: FrameEvent[]) => {
      const doc = eventLoop(`Bad${++seq}`, items, { frames: [stopFrame('f0', events, true)] });
      const c = compile(pathOf(doc), () => doc, reg);
      return c.ok ? [] : c.errors.map((e) => e.message);
    };
    expect(errs([{ source: 'lamp', type: 'valueChange' }]).join()).toContain('lamp is not a control');
    expect(errs([{ source: 'knob', type: 'panelClose' }]).join()).toContain('knob has no panelClose event');
    expect(errs([{ source: 'ghost', type: 'mouseDown' }]).join()).toContain('"ghost", which does not exist');
    expect(errs([{ source: 'panel', type: 'valueChange' }]).join()).toContain('the panel has no valueChange event');
    expect(errs([{ source: 'knob', type: 'keyDown' }, { source: 'panel', type: 'mouseDown' }])).toEqual([]);
  });

  it('lists the root panel registrations once each', () => {
    const doc = eventLoop('Regs', [item('knob', 'control', 'numeric', F64, 0)], {
      frames: [stopFrame('f0', [{ source: 'knob', type: 'valueChange' }, { source: 'knob', type: 'keyDown' }], true),
        stopFrame('f1', [{ source: 'panel', type: 'mouseDown' }], false)],
    });
    expect(registeredEvents(compiled(doc))).toEqual([
      { itemId: 'knob', type: 'valueChange' }, { itemId: 'knob', type: 'keyDown' }, { itemId: 'panel', type: 'mouseDown' },
    ]);
  });
});

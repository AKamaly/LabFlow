// Chart and graph properties on the property node (axes, plot names, update mode, cursors), through the
// real compiler and scheduler, and cursor positions from the window through the engine server.
import { describe, expect, it } from 'vitest';
import { CURSORS_TYPE, UPDATE_MODE_TYPE } from '../../shared/charts';
import { parseProgram } from '../../shared/model/schema';
import type { Diagram, DiagramNode, Frame, PanelItem, ProgramDoc, Wire } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { compile } from '../compile';
import type { EngineEvent, RunEvent } from '../contracts';
import { hostDeps } from '../host-deps';
import { run } from '../scheduler';
import { createEngineServer } from '../server';
import { memIO } from '../test-fixtures';

const reg = hostDeps().registry;
const F64: DataType = { k: 'f64' };
const BOOL: DataType = { k: 'bool' };
const STR: DataType = { k: 'string' };
const ARR: DataType = { k: 'array', of: F64 };

const item = (id: string, kind: PanelItem['kind'], type: DataType, props: Record<string, unknown> = {}): PanelItem =>
  ({ id, kind, role: 'indicator', label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value: null, props });
const node = (id: string, kind: string, config: Record<string, unknown> = {}, frames?: Frame[]): DiagramNode =>
  (frames ? { id, kind, x: 0, y: 0, config, frames } : { id, kind, x: 0, y: 0, config });
const term = (itemId: string): DiagramNode => node(itemId, 'terminal', { item: itemId });
const konst = (id: string, type: DataType, value: unknown): DiagramNode => node(id, 'const', { type, value });
let seq = 0;
function wire(from: string, to: string): Wire {
  const split = (s: string) => ({ node: s.slice(0, s.indexOf('.')), port: s.slice(s.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: split(from), to: split(to) };
}
const diagram = (nodes: DiagramNode[], wires: Wire[]): Diagram => ({ nodes, wires, notes: [] });

function program(name: string, items: PanelItem[], d: Diagram): ProgramDoc {
  const doc: ProgramDoc = { format: 'labflow.program', version: 1, id: `pr-${name}`, name, description: '',
    panel: { width: 640, height: 480, items }, diagram: d, connector: { inputs: [], outputs: [] }, icon: { text: 'P', glyph: 'none' } };
  const parsed = parseProgram(JSON.stringify(doc));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.doc;
}
const at = (doc: ProgramDoc) => `/pr/${doc.name}.lfp`;
const build = (doc: ProgramDoc) => compile(at(doc), (p) => (p === at(doc) ? doc : undefined), reg);

async function runIt(doc: ProgramDoc) {
  const c = build(doc);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const io = memIO();
  const result = await run(c.graph, io, `ch-${++seq}`).done;
  return { result, io, props: io.events.filter((e): e is Extract<RunEvent, { t: 'panelProp' }> => e.t === 'panelProp') };
}

describe('chart properties on the property node', () => {
  it('sets a graph\'s y scale and label; a set min turns autoscale off; gets read back what was set', async () => {
    const doc = program('Scale', [item('g', 'graph', ARR), item('auto', 'led', BOOL), item('min', 'numeric', F64), item('lbl', 'text', STR)], diagram([
      konst('lo', F64, -2), konst('name', STR, 'Vout'),
      node('pp', 'panel.prop', { item: 'g', props: [{ name: 'yMin', dir: 'set' }, { name: 'yLabel', dir: 'set' },
        { name: 'yAuto', dir: 'get' }, { name: 'yMin', dir: 'get' }, { name: 'yLabel', dir: 'get' }] }),
      term('auto'), term('min'), term('lbl'),
    ], [wire('lo.value', 'pp.yMin'), wire('name.value', 'pp.yLabel'), wire('pp.yAuto', 'auto.value'), wire('pp.yMin', 'min.value'), wire('pp.yLabel', 'lbl.value')]));
    const { result, io, props } = await runIt(doc);
    expect(result.status).toBe('ok');
    expect(props.map((p) => [p.prop, p.value])).toEqual([['yMin', -2], ['yAuto', false], ['yLabel', 'Vout']]);
    expect(io.indicator('auto')).toBe(false);
    expect(io.indicator('min')).toBe(-2);
    expect(io.indicator('lbl')).toBe('Vout');
  });

  it('reads saved settings: update mode as its enum index, plot names, autoscale', async () => {
    const doc = program('Saved', [item('c', 'chart', F64, { updateMode: 'sweep', plots: [{ name: 'T1' }] }),
      item('mode', 'enum', UPDATE_MODE_TYPE), item('names', 'array', { k: 'array', of: STR }), item('xa', 'led', BOOL)], diagram([
      node('pp', 'panel.prop', { item: 'c', props: [{ name: 'updateMode', dir: 'get' }, { name: 'plotNames', dir: 'get' }, { name: 'xAuto', dir: 'get' }] }),
      term('mode'), term('names'), term('xa'),
    ], [wire('pp.updateMode', 'mode.value'), wire('pp.plotNames', 'names.value'), wire('pp.xAuto', 'xa.value')]));
    const { io } = await runIt(doc);
    expect(io.indicator('mode')).toBe(2);
    expect(io.indicator('names')).toEqual(['T1']);
    expect(io.indicator('xa')).toBe(true);
  });

  it('a chart property the kind does not have is a compile error', () => {
    const z = program('NoZ', [item('g', 'graph', ARR)], diagram([node('pp', 'panel.prop', { item: 'g', props: [{ name: 'zMin', dir: 'get' }] })], []));
    const c = build(z);
    expect(!c.ok && c.errors[0].message).toContain('g (a graph) has no zMin property');
    const mode = program('NoMode', [item('g', 'xyGraph', ARR)], diagram([node('pp', 'panel.prop', { item: 'g', props: [{ name: 'updateMode', dir: 'set' }] })], []));
    expect(build(mode).ok).toBe(false);
    const num = program('NoAxis', [item('n', 'numeric', F64)], diagram([node('pp', 'panel.prop', { item: 'n', props: [{ name: 'xMin', dir: 'get' }] })], []));
    expect(build(num).ok).toBe(false);
    const ok = program('IntensityZ', [item('i', 'intensityGraph', { k: 'array', of: ARR })], diagram([node('pp', 'panel.prop', { item: 'i', props: [{ name: 'zMax', dir: 'get' }] })], []));
    expect(build(ok).ok).toBe(true);
  });

  it('history and clear chart apply to intensity charts too', () => {
    const doc = program('IHist', [item('ic', 'intensityChart', ARR)], diagram([
      node('pp', 'panel.prop', { item: 'ic', props: [{ name: 'history', dir: 'get' }] }),
      node('clr', 'panel.action', { item: 'ic', action: 'clearChart' }),
    ], []));
    expect(build(doc).ok).toBe(true);
  });
});

describe('graph cursors through the engine server', () => {
  /** Waits, then reads the graph's cursors into an indicator. */
  const cursorDoc = (name: string) => program(name, [item('g', 'graph', ARR, { cursors: [{ x: 1 }, { x: 3 }] }), item('out', 'array', CURSORS_TYPE)], diagram([
    node('S', 'sequence', { tunnels: [{ id: 'o', dir: 'out', mode: 'value' }] }, [
      { id: 'f0', diagram: diagram([konst('ms', F64, 60), node('w', 'time.wait')], [wire('ms.value', 'w.ms')]) },
      { id: 'f1', diagram: diagram([node('pp', 'panel.prop', { item: 'g', props: [{ name: 'cursors', dir: 'get' }] })], [wire('pp.cursors', '@out.tun:o')]) },
    ]),
    term('out'),
  ], [wire('S.tun:o', 'out.value')]));

  async function serve(doc: ProgramDoc, during?: (server: ReturnType<typeof createEngineServer>, runId: string) => void) {
    const events: EngineEvent[] = [];
    const server = createEngineServer((e) => events.push(e), { registry: reg, flushMs: 1 });
    const runId = `cur-${++seq}`;
    server.handle({ t: 'run', runId, root: at(doc), docs: { [at(doc)]: doc }, controls: {}, aliases: {} });
    during?.(server, runId);
    for (let i = 0; i < 100 && !events.some((e) => e.t === 'finished'); i++) await new Promise((r) => setTimeout(r, 10));
    const fin = events.find((e): e is Extract<EngineEvent, { t: 'finished' }> => e.t === 'finished');
    return fin?.indicators[at(doc)]?.['out'];
  }

  it('reads the saved cursor positions when the user has not moved them', async () => {
    expect(await serve(cursorDoc('CurSaved'))).toEqual([{ x: 1, y: 0 }, { x: 3, y: 0 }]);
  });

  it('reads where the user dragged them (a uiProp from the window)', async () => {
    const doc = cursorDoc('CurDragged');
    const out = await serve(doc, (server, runId) => {
      server.handle({ t: 'uiProp', runId, program: at(doc), callPath: '', itemId: 'g', prop: 'cursors', value: [{ x: 2.5, y: 7 }, { x: 4, y: -1 }] });
      // Junk and properties the window does not own are ignored.
      server.handle({ t: 'uiProp', runId, program: at(doc), callPath: '', itemId: 'g', prop: 'cursors', value: 'junk' });
      server.handle({ t: 'uiProp', runId, program: at(doc), callPath: '', itemId: 'g', prop: 'yMin', value: 5 });
    });
    expect(out).toEqual([{ x: 2.5, y: 7 }, { x: 4, y: -1 }]);
  });
});

describe('intensity chart writes through the engine server', () => {
  it('batches every column written within a flush, like a chart', async () => {
    const ic = item('ic', 'intensityChart', ARR);
    const doc = program('IcBatch', [ic], diagram([
      node('L', 'loop.for', { tunnels: [] }, [{ id: 'f0', diagram: diagram([konst('col', ARR, [1, 2, 3]), term('ic')], [wire('col.value', 'ic.value')]) }]),
      konst('n', { k: 'i32' }, 5),
    ], [wire('n.value', 'L.count')]));
    const events: EngineEvent[] = [];
    const server = createEngineServer((e) => events.push(e), { registry: reg, flushMs: 20 });
    server.handle({ t: 'run', runId: 'ic-1', root: at(doc), docs: { [at(doc)]: doc }, controls: {}, aliases: {} });
    for (let i = 0; i < 100 && !events.some((e) => e.t === 'finished'); i++) await new Promise((r) => setTimeout(r, 10));
    const writes = events.filter((e): e is Extract<EngineEvent, { t: 'indicator' }> => e.t === 'indicator' && e.itemId === 'ic');
    const cols = writes.flatMap((w) => (w.value as { append: unknown[] }).append);
    expect(cols).toHaveLength(5);
    expect(cols[0]).toEqual([1, 2, 3]);
  });
});

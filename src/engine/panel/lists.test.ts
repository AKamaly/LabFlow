// Tab controls, rings, listboxes, multicolumn listboxes and trees in real programs: their terminals carry their values,
// panel.write and panel.read move them, and panel.prop gets and sets their captions (items) and column titles (headers).
import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../shared/model/schema';
import type { Diagram, DiagramNode, PanelItem, ProgramDoc, Wire } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { compile } from '../compile';
import type { RunEvent } from '../contracts';
import { hostDeps } from '../host-deps';
import { propProblem, propType } from '../nodes/panelref';
import { run } from '../scheduler';
import { memIO } from '../test-fixtures';
import { initialProp } from './runtime';

const reg = hostDeps().registry;
const I32: DataType = { k: 'i32' };
const STR: DataType = { k: 'string' };
const STRS: DataType = { k: 'array', of: STR };
const ROWS: DataType = { k: 'array', of: STRS };
const PAGES: DataType = { k: 'enum', items: ['Setup', 'Measure', 'Results'] };

const item = (id: string, role: 'control' | 'indicator', kind: PanelItem['kind'], type: DataType, value: unknown,
  props: Record<string, unknown> = {}): PanelItem => ({ id, kind, role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props });
const node = (id: string, kind: string, config: Record<string, unknown> = {}): DiagramNode => ({ id, kind, x: 0, y: 0, config });
const term = (id: string) => node(id, 'terminal', { item: id });
const konst = (id: string, type: DataType, value: unknown) => node(id, 'const', { type, value });
let seq = 0;
const wire = (from: string, to: string): Wire => {
  const split = (s: string) => ({ node: s.slice(0, s.indexOf('.')), port: s.slice(s.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: split(from), to: split(to) };
};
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

async function runIt(doc: ProgramDoc, controls: Record<string, unknown> = {}) {
  const c = build(doc);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const io = memIO(controls);
  const result = await run(c.graph, io, `lists-${++seq}`).done;
  return { result, io, props: io.events.filter((e): e is Extract<RunEvent, { t: 'panelProp' }> => e.t === 'panelProp') };
}

const ring = item('ring', 'control', 'ring', I32, 10, { items: ['Low', 'Mid', 'High'], values: [10, 20, 30] });
const lb = item('lb', 'control', 'listbox', I32, 0, { items: ['a', 'b', 'c'] });
const lbMulti = item('lbm', 'control', 'listbox', { k: 'array', of: I32 }, [], { items: ['a', 'b', 'c'], multi: true });
const tree = item('tree', 'control', 'tree', STR, '', { items: ['Bench', 'Bench/PSU', 'Bench/DMM'] });
const tab = item('tab', 'control', 'tab', PAGES, 0, { items: ['Setup', 'Measure', 'Results'] });
const mc = item('mc', 'indicator', 'multicolumnListbox', I32, -1, { items: [['x', '1']], headers: ['Name', 'Value'] });

describe('list and container controls in a program', () => {
  it('terminals carry a ring\'s number, a listbox\'s rows and a tree\'s tag', async () => {
    const doc = program('Terminals', [ring, lb, lbMulti, tree,
      item('ringOut', 'indicator', 'numeric', I32, 0), item('lbOut', 'indicator', 'numeric', I32, 0),
      item('lbmOut', 'indicator', 'array', { k: 'array', of: I32 }, []), item('treeOut', 'indicator', 'text', STR, '')],
    diagram([term('ring'), term('lb'), term('lbm'), term('tree'), term('ringOut'), term('lbOut'), term('lbmOut'), term('treeOut')],
      [wire('ring.value', 'ringOut.value'), wire('lb.value', 'lbOut.value'), wire('lbm.value', 'lbmOut.value'), wire('tree.value', 'treeOut.value')]));
    const { result, io } = await runIt(doc, { ring: 30, lb: 2, lbm: [0, 2], tree: 'Bench/DMM' });
    expect(result.status).toBe('ok');
    expect(io.indicator('ringOut')).toBe(30);
    expect(io.indicator('lbOut')).toBe(2);
    expect(io.indicator('lbmOut')).toEqual([0, 2]);
    expect(io.indicator('treeOut')).toBe('Bench/DMM');
  });

  it('panel.write picks a tab page, and panel.read gives it back as the page enum', async () => {
    const seqNode: DiagramNode = { ...node('S', 'sequence', { tunnels: [{ id: 'out', dir: 'out', mode: 'value' }] }), frames: [
      { id: 'f0', diagram: diagram([konst('two', PAGES, 2), node('wr', 'panel.write', { item: 'tab' })], [wire('two.value', 'wr.value')]) },
      { id: 'f1', diagram: diagram([node('rd', 'panel.read', { item: 'tab' })], [wire('rd.value', '@out.tun:out')]) },
    ] };
    const doc = program('Tab', [tab, item('page', 'indicator', 'enum', PAGES, 0)], diagram([seqNode, term('page')], [wire('S.tun:out', 'page.value')]));
    const { result, io } = await runIt(doc);
    expect(result.status).toBe('ok');
    expect(io.indicator('page')).toBe(2);
    expect(io.events).toContainEqual(expect.objectContaining({ t: 'indicator', itemId: 'tab', value: 2 }));
  });

  it('panel.prop sets a multicolumn listbox\'s rows and headers, and reads them back', async () => {
    const rows = [['PSU', '5.0'], ['DMM', '4.98']];
    const doc = program('Rows', [mc, item('count', 'indicator', 'array', ROWS, [])], diagram([
      konst('rows', ROWS, rows), konst('heads', STRS, ['Instrument', 'Reading']),
      node('pp', 'panel.prop', { item: 'mc', props: [{ name: 'items', dir: 'set' }, { name: 'headers', dir: 'set' }, { name: 'items', dir: 'get' }] }),
      term('count'),
    ], [wire('rows.value', 'pp.items'), wire('heads.value', 'pp.headers'), wire('pp.items', 'count.value')]));
    const { result, io, props } = await runIt(doc);
    expect(result.status).toBe('ok');
    expect(io.indicator('count')).toEqual(rows);
    expect(props).toEqual([
      expect.objectContaining({ itemId: 'mc', prop: 'items', value: rows }),
      expect.objectContaining({ itemId: 'mc', prop: 'headers', value: ['Instrument', 'Reading'] }),
    ]);
  });

  it('panel.prop items works on a listbox, a ring, a tree and a tab control', async () => {
    const doc = program('Items', [lb, ring, tree, tab], diagram([
      konst('names', STRS, ['one', 'two']),
      node('a', 'panel.prop', { item: 'lb', props: [{ name: 'items', dir: 'set' }] }),
      node('b', 'panel.prop', { item: 'ring', props: [{ name: 'items', dir: 'set' }] }),
      node('c', 'panel.prop', { item: 'tree', props: [{ name: 'items', dir: 'set' }] }),
      node('d', 'panel.prop', { item: 'tab', props: [{ name: 'items', dir: 'set' }] }),
    ], ['a', 'b', 'c', 'd'].map((n) => wire('names.value', `${n}.items`))));
    const { result, props } = await runIt(doc);
    expect(result.status).toBe('ok');
    expect(props.map((p) => [p.itemId, p.value])).toEqual([['lb', ['one', 'two']], ['ring', ['one', 'two']], ['tree', ['one', 'two']], ['tab', ['one', 'two']]]);
  });

  it('refuses headers on a listbox and items on a numeric when compiling', () => {
    const bad = program('Bad', [lb, item('n', 'control', 'numeric', { k: 'f64' }, 0)], diagram([
      node('h', 'panel.prop', { item: 'lb', props: [{ name: 'headers', dir: 'get' }] }),
      node('i', 'panel.prop', { item: 'n', props: [{ name: 'items', dir: 'get' }] }),
    ], []));
    const c = build(bad);
    expect(c.ok).toBe(false);
    const text = c.ok ? '' : c.errors.map((e) => e.message).join('\n');
    expect(text).toContain('has no headers property');
    expect(text).toContain('has no items property');
  });
});

describe('list property types and starting values', () => {
  it('types items as rows of cells for a multicolumn listbox, else as a list of text', () => {
    expect(propType('items', I32, 'multicolumnListbox')).toEqual(ROWS);
    expect(propType('items', I32, 'listbox')).toEqual(STRS);
    expect(propType('items', PAGES, 'tab')).toEqual(STRS);
    expect(propType('headers', I32, 'multicolumnListbox')).toEqual(STRS);
    expect(propProblem('items', { kind: 'tree', label: 't' })).toBeNull();
    expect(propProblem('headers', { kind: 'tree', label: 't' })).toContain('no headers');
  });

  it('starts from the saved captions, rows and headers', () => {
    expect(initialProp(tab, 'items')).toEqual(['Setup', 'Measure', 'Results']);
    expect(initialProp(ring, 'items')).toEqual(['Low', 'Mid', 'High']);
    expect(initialProp(mc, 'items')).toEqual([['x', '1']]);
    expect(initialProp(mc, 'headers')).toEqual(['Name', 'Value']);
    expect(initialProp(lb, 'headers')).toEqual([]);
  });
});

// Classes: class nodes compiled against .lfclass files and run by the real scheduler.
import { describe, expect, it } from 'vitest';
import { newMethodProgram, serializeClass, type ClassDoc } from '../../shared/model/classdoc';
import type { DiagramNode, PanelItem, ProgramDoc, Wire } from '../../shared/model/types';
import type { DataType, ErrorValue } from '../../shared/types/datatype';
import { compile } from '../compile';
import { NodeRegistry } from '../registry';
import { run } from '../scheduler';
import { memIO } from '../test-fixtures';
import { registerAll } from './index';
import { CAST_ERROR_CODE } from './objects';

const reg = new NodeRegistry();
registerAll(reg);

const F64: DataType = { k: 'f64' };
const STR: DataType = { k: 'string' };
const ERR: DataType = { k: 'error' };
const obj = (cls: string): DataType => ({ k: 'object', class: `/c/${cls}.lfclass` });

const item = (id: string, role: 'control' | 'indicator', type: DataType, value: unknown = null): PanelItem =>
  ({ id, kind: type.k === 'object' ? 'record' : 'numeric', role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props: {} });
const node = (id: string, kind: string, config: Record<string, unknown> = {}, x = 0): DiagramNode => ({ id, kind, x, y: 0, config });
const term = (id: string, x = 0): DiagramNode => node(id, 'terminal', { item: id }, x);
const konst = (id: string, type: DataType, value: unknown): DiagramNode => node(id, 'const', { type, value });
let seq = 0;
const wire = (from: string, to: string): Wire => {
  const s = (x: string) => ({ node: x.slice(0, x.indexOf('.')), port: x.slice(x.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: s(from), to: s(to) };
};
const prog = (name: string, items: PanelItem[], nodes: DiagramNode[], wires: Wire[], inputs: string[] = [], outputs: string[] = []): ProgramDoc => ({
  format: 'labflow.program', version: 1, id: name, name, description: '', panel: { width: 400, height: 300, items },
  diagram: { nodes, wires, notes: [] }, connector: { inputs, outputs }, icon: { text: name, glyph: 'none' },
});
const cls = (name: string, parent: string | null, fields: ClassDoc['fields'], methods: ClassDoc['methods']): ClassDoc =>
  JSON.parse(serializeClass({ format: 'labflow.class', version: 1, name, parent, fields, methods }));

/** A method: object in and out first, then extra connector items, with a diagram between them. */
function method(cls: string, name: string, extra: PanelItem[], nodes: DiagramNode[], wires: Wire[]): ProgramDoc {
  const p = newMethodProgram(`/c/${cls}.lfclass`, cls, name);
  p.panel.items.push(...extra);
  p.diagram.nodes.push(...extra.map((i) => term(i.id)), ...nodes);
  if (wires.length) p.diagram.wires = wires;   // replaces the straight object wire when the method changes the object
  p.connector.inputs.push(...extra.filter((i) => i.role === 'control').map((i) => i.id));
  p.connector.outputs.push(...extra.filter((i) => i.role === 'indicator').map((i) => i.id));
  return p;
}

/** Shape (name, dynamic area = 0) and Square (private side, area = side * side, static setSide). */
function library(): Record<string, unknown> {
  const area = item('area', 'indicator', F64, 0);
  return {
    '/c/Shape.lfclass': cls('Shape', null, [{ name: 'name', type: STR, private: false }],
      [{ name: 'area', path: 'shape-area.lfp', dynamic: true, scope: 'public' }]),
    '/c/shape-area.lfp': method('Shape', 'area', [area], [konst('zero', F64, 0)], [wire('obj.value', 'objOut.value'), wire('zero.value', 'area.value')]),
    '/c/Square.lfclass': cls('Square', 'Shape.lfclass', [{ name: 'side', type: F64, private: true }], [
      { name: 'area', path: 'square-area.lfp', dynamic: true, scope: 'public' },
      { name: 'setSide', path: 'square-set-side.lfp', dynamic: false, scope: 'public' },
    ]),
    '/c/square-area.lfp': method('Square', 'area', [area], [node('get', 'obj.get', { field: 'side' }), node('mul', 'num.mul')], [
      wire('obj.value', 'objOut.value'), wire('obj.value', 'get.object'), wire('get.value', 'mul.a'), wire('get.value', 'mul.b'), wire('mul.value', 'area.value'),
    ]),
    '/c/square-set-side.lfp': method('Square', 'setSide', [item('side', 'control', F64, 0)], [node('set', 'obj.set', { field: 'side' })], [
      wire('obj.value', 'set.object'), wire('side.value', 'set.value'), wire('set.object', 'objOut.value'),
    ]),
    '/c/Circle.lfclass': cls('Circle', null, [], []),
  };
}

function build(docs: Record<string, unknown>, root: string, main: ProgramDoc) {
  const all = { ...docs, [root]: main };
  return compile(root, (p) => all[p] as ProgramDoc | undefined, reg);
}

async function runMain(docs: Record<string, unknown>, main: ProgramDoc) {
  const c = build(docs, '/c/main.lfp', main);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const io = memIO();
  const result = await run(c.graph, io, `obj-${++seq}`).done;
  return { result, io };
}

/** New Square -> setSide(side) -> area (called through Shape, dynamic). */
function squareArea(side: number, via = 'Shape.lfclass'): ProgramDoc {
  return prog('main', [item('area', 'indicator', F64, 0)], [
    node('new', 'obj.new', { class: 'Square.lfclass' }), konst('side', F64, side),
    node('set', 'obj.call', { class: 'Square.lfclass', method: 'setSide' }, 100),
    node('carea', 'obj.call', { class: via, method: 'area' }, 200), term('area', 300),
  ], [
    wire('new.object', 'set.in:obj'), wire('side.value', 'set.in:side'), wire('set.out:objOut', 'carea.in:obj'), wire('carea.out:area', 'area.value'),
  ]);
}

describe('classes', () => {
  it('child object flows into a parent-typed input', async () => {
    const docs = library();
    docs['/c/name-of.lfp'] = prog('nameOf', [item('shape', 'control', obj('Shape')), item('name', 'indicator', STR, '')],
      [term('shape'), node('get', 'obj.get', { field: 'name' }), term('name')],
      [wire('shape.value', 'get.object'), wire('get.value', 'name.value')], ['shape'], ['name']);
    const main = prog('main', [item('name', 'indicator', STR, '')], [
      node('new', 'obj.new', { class: 'Square.lfclass' }), konst('n', STR, 'tile'), node('set', 'obj.set', { field: 'name' }),
      node('sub', 'sub', { path: 'name-of.lfp' }), term('name'),
    ], [wire('new.object', 'set.object'), wire('n.value', 'set.value'), wire('set.object', 'sub.in:shape'), wire('sub.out:name', 'name.value')]);
    const { result, io } = await runMain(docs, main);
    expect(result.status).toBe('ok');
    expect(io.indicator('name')).toBe('tile');
  });

  it('dynamic dispatch runs the child override', async () => {
    const { result, io } = await runMain(library(), squareArea(3));
    expect(result.status).toBe('ok');
    expect(io.indicator('area')).toBe(9);
  });

  it('dynamic dispatch on a parent object runs the parent method', async () => {
    const main = prog('main', [item('area', 'indicator', F64, -1)], [
      node('new', 'obj.new', { class: 'Shape.lfclass' }), node('carea', 'obj.call', { class: 'Shape.lfclass', method: 'area' }, 100), term('area', 200),
    ], [wire('new.object', 'carea.in:obj'), wire('carea.out:area', 'area.value')]);
    const { io } = await runMain(library(), main);
    expect(io.indicator('area')).toBe(0);
  });

  it('a child that does not override inherits the parent method', async () => {
    const docs = library();
    docs['/c/Blob.lfclass'] = cls('Blob', 'Shape.lfclass', [], []);
    const main = prog('main', [item('area', 'indicator', F64, -1)], [
      node('new', 'obj.new', { class: 'Blob.lfclass' }), node('carea', 'obj.call', { class: 'Shape.lfclass', method: 'area' }, 100), term('area', 200),
    ], [wire('new.object', 'carea.in:obj'), wire('carea.out:area', 'area.value')]);
    const { io } = await runMain(docs, main);
    expect(io.indicator('area')).toBe(0);
  });

  it('private field outside the class is a compile error', () => {
    const main = prog('main', [item('side', 'indicator', F64, 0)], [
      node('new', 'obj.new', { class: 'Square.lfclass' }), node('get', 'obj.get', { field: 'side' }), term('side'),
    ], [wire('new.object', 'get.object'), wire('get.value', 'side.value')]);
    const c = build(library(), '/c/main.lfp', main);
    expect(c.ok).toBe(false);
    if (!c.ok) {
      expect(c.errors.map((e) => e.message).join('\n')).toContain('side is private to Square');
      expect(c.errors[0].nodeId).toBe('get');
    }
  });

  it('public fields are readable anywhere', () => {
    const main = prog('main', [item('name', 'indicator', STR, '')], [
      node('new', 'obj.new', { class: 'Square.lfclass' }), node('get', 'obj.get', { field: 'name' }), term('name'),
    ], [wire('new.object', 'get.object'), wire('get.value', 'name.value')]);
    expect(build(library(), '/c/main.lfp', main).ok).toBe(true);
  });

  it('mismatched override connector is a compile error', () => {
    const docs = library();
    docs['/c/Bad.lfclass'] = cls('Bad', 'Shape.lfclass', [], [{ name: 'area', path: 'bad-area.lfp', dynamic: true, scope: 'public' }]);
    docs['/c/bad-area.lfp'] = method('Bad', 'area', [item('area', 'indicator', STR, '')], [], []);
    const main = prog('main', [], [node('new', 'obj.new', { class: 'Bad.lfclass' })], []);
    const c = build(docs, '/c/main.lfp', main);
    expect(c.ok).toBe(false);
    if (!c.ok) {
      const msg = c.errors.map((e) => e.message).join('\n');
      expect(msg).toContain('Bad.area does not match Shape.area');
      expect(msg).toContain('output 2 is text here and number in the parent method');
    }
  });

  it('cast to an unrelated class sets 5401', async () => {
    const main = prog('main', [item('err', 'indicator', ERR, null)], [
      node('new', 'obj.new', { class: 'Shape.lfclass' }), node('cast', 'obj.cast', { class: 'Circle.lfclass' }, 100), term('err', 200),
    ], [wire('new.object', 'cast.object'), wire('cast.errOut', 'err.value')]);
    const { result, io } = await runMain(library(), main);
    expect(result.status).toBe('ok');
    expect((io.indicator('err') as ErrorValue).status).toBe(true);
    expect((io.indicator('err') as ErrorValue).code).toBe(CAST_ERROR_CODE);
    expect(CAST_ERROR_CODE).toBe(5401);
  });

  it('cast of a child to its parent and back keeps the object', async () => {
    const main = prog('main', [item('area', 'indicator', F64, -1), item('err', 'indicator', ERR, null)], [
      node('new', 'obj.new', { class: 'Square.lfclass' }), konst('side', F64, 4),
      node('set', 'obj.call', { class: 'Square.lfclass', method: 'setSide' }, 50),
      node('up', 'obj.cast', { class: 'Shape.lfclass' }, 100), node('down', 'obj.cast', { class: 'Square.lfclass' }, 150),
      node('carea', 'obj.call', { class: 'Square.lfclass', method: 'area' }, 200), term('area', 300), term('err', 300),
    ], [
      wire('new.object', 'set.in:obj'), wire('side.value', 'set.in:side'), wire('set.out:objOut', 'up.object'), wire('up.object', 'down.object'),
      wire('up.errOut', 'down.errIn'), wire('down.object', 'carea.in:obj'), wire('down.errOut', 'err.value'), wire('carea.out:area', 'area.value'),
    ]);
    const { io } = await runMain(library(), main);
    expect(io.indicator('area')).toBe(16);
    expect((io.indicator('err') as ErrorValue).status).toBe(false);
  });

  it('a parent object does not flow into a child-typed input', () => {
    const main = prog('main', [], [
      node('new', 'obj.new', { class: 'Shape.lfclass' }), konst('side', F64, 1),
      node('set', 'obj.call', { class: 'Square.lfclass', method: 'setSide' }, 100),
    ], [wire('new.object', 'set.in:obj'), wire('side.value', 'set.in:side')]);
    const c = build(library(), '/c/main.lfp', main);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.errors[0].message).toContain('needs a Square object, but the wire brings a Shape object');
  });

  it('a missing class, a missing method and a parent cycle are compile errors', () => {
    const docs = library();
    docs['/c/A.lfclass'] = cls('A', 'B.lfclass', [], []);
    docs['/c/B.lfclass'] = cls('B', 'A.lfclass', [], []);
    const main = prog('main', [], [
      node('n1', 'obj.new', { class: 'Nope.lfclass' }), node('n2', 'obj.new', { class: 'A.lfclass' }),
      node('n3', 'obj.new', { class: 'Shape.lfclass' }), node('call', 'obj.call', { class: 'Shape.lfclass', method: 'volume' }),
    ], [wire('n3.object', 'call.object')]);
    const c = build(docs, '/c/main.lfp', main);
    expect(c.ok).toBe(false);
    if (!c.ok) {
      const msg = c.errors.map((e) => e.message).join('\n');
      expect(msg).toContain('the class /c/Nope.lfclass was not found');
      expect(msg).toContain('inherits from itself');
      expect(msg).toContain('Shape has no method named "volume"');
    }
  });

  it('a private method can be called only by its own class', () => {
    const docs = library();
    (docs['/c/Shape.lfclass'] as ClassDoc).methods[0].scope = 'private';
    const c = build(docs, '/c/main.lfp', squareArea(2));
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.errors.map((e) => e.message).join('\n')).toContain('area is private to Shape');
  });

  it('parallel dynamic calls each run their own class', async () => {
    const docs = library();
    const main = prog('main', [item('a', 'indicator', F64, -1), item('b', 'indicator', F64, -1)], [
      node('sq', 'obj.new', { class: 'Square.lfclass' }), konst('side', F64, 5),
      node('set', 'obj.call', { class: 'Square.lfclass', method: 'setSide' }),
      node('sh', 'obj.new', { class: 'Shape.lfclass' }),
      node('c1', 'obj.call', { class: 'Shape.lfclass', method: 'area' }), node('c2', 'obj.call', { class: 'Shape.lfclass', method: 'area' }),
      term('a'), term('b'),
    ], [
      wire('sq.object', 'set.in:obj'), wire('side.value', 'set.in:side'), wire('set.out:objOut', 'c1.in:obj'), wire('sh.object', 'c2.in:obj'),
      wire('c1.out:area', 'a.value'), wire('c2.out:area', 'b.value'),
    ]);
    const { io } = await runMain(docs, main);
    expect([io.indicator('a'), io.indicator('b')]).toEqual([25, 0]);
  });
});

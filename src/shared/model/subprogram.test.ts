import { describe, expect, it } from 'vitest';
import { createSubprogramFromSelection } from './subprogram';
import { compile, describePorts } from '../../engine/compile';
import { run } from '../../engine/scheduler';
import type { ProgramDoc } from './types';
import { parseProgram, serializeProgram } from './schema';
import { F64, I32, ProgramBuilder, fakeRegistry, memIO } from '../../engine/test-fixtures';

const reg = fakeRegistry();
const ROOT = '/p/main.lfp';
const CHILD = '/p/sub/calc.lfp';

async function result(docs: Record<string, ProgramDoc>, item: string): Promise<unknown> {
  const r = compile(ROOT, (p) => docs[p], reg);
  if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('\n'));
  const io = memIO();
  const res = await run(r.graph, io, 'r1').done;
  expect(res.status).toBe('ok');
  return io.indicator(item, ROOT);
}

/** r = x * y + x */
function mainDoc(): ProgramDoc {
  return new ProgramBuilder('Main')
    .control('x', F64, 3, { x: 0, y: 0 }).control('y', I32, 4, { x: 0, y: 60 })
    .node('mul', 'num.mul', {}, 100, 20).node('add', 'num.add', {}, 200, 20).indicator('r', F64, { x: 300, y: 20 })
    .wire('x.value', 'mul.a').wire('y.value', 'mul.b').wire('mul.result', 'add.a').wire('x.value', 'add.b')
    .wire('add.result', 'r.value').doc;
}

describe('createSubprogramFromSelection', () => {
  it('extracting [mul, add] makes a child with 2 inputs and 1 output and keeps the parent result', async () => {
    const doc = mainDoc();
    expect(await result({ [ROOT]: doc }, 'r')).toBe(15);
    const typeOf = describePorts(ROOT, (p) => (p === ROOT ? doc : undefined), reg);
    const { parent, child } = createSubprogramFromSelection(doc, '', ['mul', 'add'], 'Calc', 'sub/calc.lfp', typeOf);
    expect(child.connector.inputs).toHaveLength(2);
    expect(child.connector.outputs).toHaveLength(1);
    expect(await result({ [ROOT]: parent, [CHILD]: child }, 'r')).toBe(15);
    // the original doc is untouched
    expect(doc.diagram.nodes.map((n) => n.id)).toContain('mul');
  });

  it('names items after their source ports and picks kinds by type', () => {
    const doc = mainDoc();
    const typeOf = describePorts(ROOT, (p) => (p === ROOT ? doc : undefined), reg);
    const { parent, child } = createSubprogramFromSelection(doc, '', ['mul', 'add'], 'Calc', 'sub/calc.lfp', typeOf);
    const items = child.panel.items.map((i) => ({ label: i.label, role: i.role, kind: i.kind, type: i.type.k }));
    expect(items).toEqual([
      { label: 'x', role: 'control', kind: 'numeric', type: 'f64' },
      { label: 'y', role: 'control', kind: 'numeric', type: 'i32' },
      { label: 'result', role: 'indicator', kind: 'numeric', type: 'f64' },
    ]);
    const sub = parent.diagram.nodes.find((n) => n.kind === 'sub')!;
    expect(sub.config).toEqual({ path: 'sub/calc.lfp' });
    expect(parent.diagram.nodes.map((n) => n.id).sort()).toEqual(['r', sub.id, 'x', 'y'].sort());
    // both documents still pass the file format checks
    expect(parseProgram(serializeProgram(parent)).ok).toBe(true);
    expect(parseProgram(serializeProgram(child)).ok).toBe(true);
  });

  it('works inside a loop frame', async () => {
    const doc = new ProgramBuilder('Main').const('n', I32, 3).indicator('sum', F64)
      .struct('L', 'loop.for', { shifts: [{ id: 's', type: F64 }] }, [
        (f) => f.node('inc', 'num.inc', {}, 10, 10).node('add', 'num.add', {}, 50, 10)
          .wire('@in.i', 'inc.x').wire('@in.sr:s', 'add.a').wire('inc.result', 'add.b').wire('add.result', '@out.sr:s'),
      ])
      .wire('n.value', 'L.count').wire('L.sr:s', 'sum.value').doc;
    expect(await result({ [ROOT]: doc }, 'sum')).toBe(6);
    const typeOf = describePorts(ROOT, (p) => (p === ROOT ? doc : undefined), reg);
    const { parent, child } = createSubprogramFromSelection(doc, 'L/f0', ['inc', 'add'], 'Step', 'sub/calc.lfp', typeOf);
    expect(child.panel.items.map((i) => i.label)).toEqual(['i', 's', 'result']);
    expect(await result({ [ROOT]: parent, [CHILD]: child }, 'sum')).toBe(6);
  });

  it('refuses panel terminals in the selection', () => {
    expect(() => createSubprogramFromSelection(mainDoc(), '', ['x', 'mul'], 'Calc', 'calc.lfp'))
      .toThrow('Panel terminals cannot move into a subprogram. Leave them out of the selection.');
  });

  it('I7: refuses a structure whose frame holds a panel terminal (the Stop button in a While Loop)', () => {
    const doc = new ProgramBuilder('Main').control('stop', { k: 'bool' }, false, { x: 0, y: 0 })
      .struct('L', 'loop.while', {}, [(f) => f.node('s', 'terminal', { item: 'stop' }).wire('s.value', '@out.stop')]).doc;
    const before = structuredClone(doc);
    expect(() => createSubprogramFromSelection(doc, '', ['L'], 'Calc', 'calc.lfp'))
      .toThrow('Panel terminals cannot move into a subprogram. While Loop (L) holds the terminal of "stop". '
        + 'Move it out of the structure, or leave the structure out of the selection.');
    expect(doc).toEqual(before);   // nothing changed in the parent
  });

  it('I7: refuses a structure with an event frame that handles a panel item', () => {
    const doc = new ProgramBuilder('Main').control('btn', { k: 'bool' }, false, { x: 0, y: 0 })
      .struct('E', 'event', { tunnels: [], dynamic: [] }, [() => {}], [{ events: [{ source: 'btn', type: 'valueChange' }] }]).doc;
    expect(() => createSubprogramFromSelection(doc, '', ['E'], 'Calc', 'calc.lfp'))
      .toThrow(/Event Structure \(E\) handles events of "btn"/);
  });
});

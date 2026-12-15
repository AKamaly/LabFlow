// Structures and constants in palette search and Quick Add: found by the words people type, ranked first, and
// placed as real structures and constants.
import { describe, expect, it } from 'vitest';
import { registerAll } from '../../engine/nodes';
import { NodeRegistry } from '../../engine/registry';
import { describe as describeCatalog } from '../../shared/catalog';
import { applyOp, resolveFrame } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import { Catalog } from '../store/catalog';
import { controlCatalogEntries, diagramCatalogEntries, nodeCatalogEntries } from './catalog';
import { insertEntryOps, preferredSide } from './insert';
import { searchCatalog } from './search';

const reg = new NodeRegistry();
registerAll(reg);
const catalog = new Catalog(describeCatalog(reg));
const ports = (k: string, c: Record<string, unknown>) => catalog.ports(k, c);
// Everything Quick Add offers, as the shell builds it (pick.ts allEntries, minus project subprograms).
const all = [...diagramCatalogEntries(), ...nodeCatalogEntries(catalog.list()), ...controlCatalogEntries()];
const top = (q: string) => searchCatalog(q, all)[0];
const ids = (q: string, n = 5) => searchCatalog(q, all).slice(0, n).map((e) => e.id);

describe('search finds structures and constants', () => {
  it.each([
    ['while', 'structure:loop.while'],
    ['while loop', 'structure:loop.while'],
    ['for loop', 'structure:loop.for'],
    ['for', 'structure:loop.for'],
    ['case', 'structure:case'],
    ['case structure', 'structure:case'],
    ['sequence', 'structure:sequence'],
    ['event', 'structure:event'],
    ['event structure', 'structure:event'],
    ['timed loop', 'structure:loop.timed'],
    ['diagram disable', 'structure:disable.always'],
    ['formula', 'math.formula'],
    ['numeric constant', 'const:f64'],
    ['string constant', 'const:string'],
    ['boolean constant', 'const:bool'],
    ['array constant', 'const:array'],
    ['path constant', 'const:path'],
    ['enum constant', 'const:enum'],
    ['stop button', 'control:button:control'],
  ])('%s ranks %s first', (q, id) => {
    expect(top(q).id).toBe(id);
  });

  it('"while" puts While Loop above Butterworth Filter', () => {
    const r = ids('while', 20);
    expect(r[0]).toBe('structure:loop.while');
    const bw = all.find((e) => /butterworth/i.test(e.title));
    if (bw) expect(r.indexOf(bw.id) === -1 || r.indexOf(bw.id) > 0).toBe(true);
  });

  it('"loop" lists the loops before anything else, and "structure" and "constant" list their families', () => {
    expect(ids('loop', 3).sort()).toEqual(['structure:loop.for', 'structure:loop.timed', 'structure:loop.while']);
    expect(ids('structure', 5).every((id) => id.startsWith('structure:'))).toBe(true);
    expect(ids('constant', 6).every((id) => id.startsWith('const:'))).toBe(true);
  });
});

describe('placing structures and constants', () => {
  it('a While Loop entry adds a loop.while with a stop condition, in the frame under the pointer', () => {
    const e = all.find((x) => x.id === 'structure:loop.while')!;
    const r = insertEntryOps(e, { doc: newProgram('A'), frame: '', at: { x: 101, y: 99 }, ports });
    expect(r.ops).toEqual([expect.objectContaining({ op: 'addNode', frame: '', node: expect.objectContaining({ id: 'n1', kind: 'loop.while', x: 104, y: 96, config: expect.objectContaining({ stopWhen: 'true' }) }) })]);
    const doc = r.ops.reduce(applyOp, newProgram('A'));
    const inner = insertEntryOps(all.find((x) => x.id === 'structure:loop.timed')!, { doc, frame: 'n1/f0', at: { x: 16, y: 16 }, ports });
    expect(inner.ops[0]).toMatchObject({ op: 'addNode', frame: 'n1/f0', node: { kind: 'loop.timed' } });
  });

  it('a constant entry adds a typed constant, and feeds the selected input', () => {
    const doc = applyOp(newProgram('B'), { op: 'addNode', frame: '', node: { id: 'n1', kind: 'time.wait', x: 200, y: 0, config: {} } });
    const e = all.find((x) => x.id === 'const:f64')!;
    expect(preferredSide(e)).toBe('in');
    const r = insertEntryOps(e, { doc, frame: '', at: { x: 0, y: 0 }, ports,
      selected: { frame: '', node: 'n1', port: 'ms', dir: 'in', type: { k: 'f64' } } });
    expect(r.ops[0]).toMatchObject({ op: 'addNode', node: { kind: 'const', config: { type: { k: 'f64' }, value: 0 } } });
    expect(r.ops[1]).toMatchObject({ op: 'connect', wire: { from: { node: 'n2', port: 'value' }, to: { node: 'n1', port: 'ms' } } });
    const s = insertEntryOps(all.find((x) => x.id === 'const:string')!, { doc, frame: '', at: { x: 0, y: 0 }, ports });
    expect(s.ops[0]).toMatchObject({ node: { config: { type: { k: 'string' }, value: '' } } });
  });

  it('a control picked with the pointer inside a loop puts its terminal inside that loop', () => {
    let doc = insertEntryOps(all.find((x) => x.id === 'structure:loop.while')!, { doc: newProgram('C'), frame: '', at: { x: 200, y: 0 }, ports })
      .ops.reduce(applyOp, newProgram('C'));
    const r = insertEntryOps(all.find((x) => x.id === 'control:button:control')!, { doc, frame: 'n1/f0', at: { x: 40, y: 48 }, ports, newId: () => 'b' });
    doc = r.ops.reduce(applyOp, doc);
    expect(r.node).toEqual({ frame: 'n1/f0', id: 'tb' });
    expect(doc.diagram.nodes.map((n) => n.kind)).toEqual(['loop.while']);
    expect(resolveFrame(doc.diagram, 'n1/f0').nodes).toEqual([expect.objectContaining({ id: 'tb', kind: 'terminal', x: 40, y: 48 })]);
  });
});

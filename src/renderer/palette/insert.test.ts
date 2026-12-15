import { describe, expect, it } from 'vitest';
import { compile } from '../../engine/compile';
import { registerAll } from '../../engine/nodes';
import { NodeRegistry } from '../../engine/registry';
import { describe as describeCatalog } from '../../shared/catalog';
import { applyOp } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import type { ProgramDoc } from '../../shared/model/types';
import { inferTypes } from '../diagram/infer';
import { Catalog } from '../store/catalog';
import { controlCatalogEntries, nodeCatalogEntries } from './catalog';
import { insertEntryOps, preferredSide, selectedPortOf, type InsertResult } from './insert';

const reg = new NodeRegistry();
registerAll(reg);
const catalog = new Catalog(describeCatalog(reg));
const ports = (k: string, c: Record<string, unknown>) => catalog.ports(k, c);
const nodes = nodeCatalogEntries(catalog.list());
const entry = (id: string) => [...nodes, ...controlCatalogEntries()].find((e) => e.id === id)!;
let seq = 0;
const newId = () => `x${++seq}`;

function pick(doc: ProgramDoc, id: string, sel: InsertResult['node'] | null, at = { x: 100, y: 100 }): { doc: ProgramDoc; r: InsertResult } {
  const selected = selectedPortOf(doc, sel ?? null, inferTypes(doc.diagram, catalog, doc.panel.items), ports, preferredSide(entry(id)));
  const r = insertEntryOps(entry(id), { doc, frame: '', at, ports, selected, newId });
  return { doc: r.ops.reduce(applyOp, doc), r };
}

describe('Quick Add insertion (I1)', () => {
  it('a node with nothing selected is one addNode at the pointer, snapped', () => {
    const { r } = pick(newProgram('A'), 'sig.sine', null, { x: 101, y: 203 });
    expect(r.ops).toEqual([{ op: 'addNode', frame: '', node: { id: 'n1', kind: 'sig.sine', x: 104, y: 200, config: {} } }]);
  });

  it('sine with three controls, then stats, then a numeric indicator, each picked with the last node selected: it compiles', () => {
    let { doc, r } = pick(newProgram('A'), 'sig.sine', null);
    const sine = r.node!;
    for (const port of ['freq', 'n', 'fs']) {
      let c: InsertResult;
      ({ doc, r: c } = pick(doc, 'control:numeric:control', sine, { x: 20, y: 100 }));
      expect(c.ops[1]).toMatchObject({ op: 'connect', wire: { to: { node: 'n1', port } } });
    }
    ({ doc, r } = pick(doc, 'sig.stats', sine, { x: 300, y: 100 }));
    expect(r.ops[1]).toEqual({ op: 'connect', frame: '', wire: { id: 'w4', from: { node: 'n1', port: 'wave' }, to: { node: 'n2', port: 'signal' } } });
    ({ doc, r } = pick(doc, 'control:numeric:indicator', r.node!, { x: 500, y: 100 }));
    expect(r.ops[0]).toMatchObject({ op: 'addPanelItem', item: { kind: 'numeric', role: 'indicator' }, terminal: { x: 504, y: 104 } });
    expect(r.ops[1]).toMatchObject({ op: 'connect', wire: { from: { node: 'n2', port: 'mean' }, to: { port: 'value' } } });
    expect(doc.diagram.wires).toHaveLength(5);
    const c = compile('/a.lfp', (p) => (p === '/a.lfp' ? doc : undefined), reg);
    expect(c.ok ? [] : c.errors).toEqual([]);
  });

  it('a control with a node input selected feeds that input', () => {
    let { doc, r } = pick(newProgram('B'), 'num.sqrt', null);
    ({ r } = pick(doc, 'control:numeric:control', r.node!, { x: 20, y: 20 }));
    expect(r.ops[1]).toMatchObject({ op: 'connect', wire: { to: { node: 'n1' } } });
  });

  it('a label never wires, and a subprogram is a sub node with its path', () => {
    let { doc, r } = pick(newProgram('C'), 'sig.sine', null);
    ({ r } = pick(doc, 'control:label:indicator', r.node!));
    expect(r.ops).toHaveLength(1);
    const sub = insertEntryOps({ id: 'sub:lib/x.lfp', title: 'X', aliases: [], category: 'Subprograms', kind: 'sub' },
      { doc, frame: '', at: { x: 0, y: 0 }, ports });
    expect(sub.ops[0]).toMatchObject({ op: 'addNode', node: { kind: 'sub', config: { path: 'lib/x.lfp' } } });
  });
});

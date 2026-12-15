import { describe, expect, it } from 'vitest';
import { registerAll } from '../../engine/nodes';
import { NodeRegistry } from '../../engine/registry';
import { describe as describeCatalog } from '../../shared/catalog';
import { applyOp, resolveFrame } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import { newStructure } from '../diagram/create';
import { CONTROL_ENTRIES, nodeCatalogEntries } from '../palette/catalog';
import { Catalog } from '../store/catalog';
import { controlPaletteGroups, nodePaletteGroups, type PaletteItem } from './palette-order';
import { diagramPlaceOps, panelPlaceOps } from './place';

const reg = new NodeRegistry();
registerAll(reg);
const catalog = new Catalog(describeCatalog(reg));
const ports = (k: string, c: Record<string, unknown>) => catalog.ports(k, c);
const nodeItems = nodePaletteGroups(nodeCatalogEntries(catalog.list())).flatMap((g) => g.items);
const item = (title: string): PaletteItem => nodeItems.find((i) => i.title === title)!;
const control = (title: string): PaletteItem => controlPaletteGroups(CONTROL_ENTRIES).flatMap((g) => g.items).find((i) => i.title === title)!;

describe('palette at the cursor', () => {
  it('inserts a node at the click point on the diagram, snapped to the grid', () => {
    const r = diagramPlaceOps(item('Add'), { doc: newProgram('A'), frame: '', at: { x: 213, y: 141 }, ports });
    expect(r.ops).toEqual([{ op: 'addNode', frame: '', node: { id: 'n1', kind: 'num.add', x: 216, y: 144, config: {} } }]);
  });

  it('inserts inside the loop that was right-clicked, at the point inside that frame', () => {
    let doc = newProgram('A');
    doc = applyOp(doc, { op: 'addNode', frame: '', node: newStructure('loop.for', 'L', 40, 40) });
    const r = diagramPlaceOps(item('Number Constant'), { doc, frame: 'L/f0', at: { x: 50, y: 61 }, ports });
    doc = r.ops.reduce(applyOp, doc);
    const placed = resolveFrame(doc.diagram, 'L/f0').nodes;
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ kind: 'const', x: 48, y: 64, config: { type: { k: 'f64' } } });
  });

  it('places a structure at the click point', () => {
    const r = diagramPlaceOps(item('While Loop'), { doc: newProgram('A'), frame: '', at: { x: 300, y: 20 }, ports });
    expect(r.ops[0]).toMatchObject({ op: 'addNode', frame: '', node: { kind: 'loop.while', x: 304, y: 24 } });
  });

  it('inserts a control at the click point on the panel', () => {
    let n = 0;
    const r = panelPlaceOps(control('Slider'), newProgram('A'), { x: 101, y: 59 }, () => `id${++n}`);
    expect(r.ops).toHaveLength(1);
    expect(r.ops[0]).toMatchObject({ op: 'addPanelItem', item: { kind: 'slider', x: 104, y: 56 } });
  });

  it('refuses a control on the diagram and a node on the panel', () => {
    expect(() => diagramPlaceOps(control('Slider'), { doc: newProgram('A'), frame: '', at: { x: 0, y: 0 }, ports })).toThrow('Controls go on the panel.');
    expect(() => panelPlaceOps(item('Add'), newProgram('A'), { x: 0, y: 0 })).toThrow('Only controls go on the panel.');
  });
});

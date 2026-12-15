import { describe, expect, it } from 'vitest';
import { findInDocs } from './find';
import { baseDoc, item, node } from '../../shared/model/test-fixtures';
import { newProgram } from '../../shared/model/schema';

describe('findInDocs', () => {
  const a = baseDoc();
  a.name = 'Alpha';
  a.diagram.nodes[0].label = 'Supply Add';
  a.diagram.nodes.push(node('c1', 'const', 0, 0, { config: { type: { k: 'f64' }, value: 3.3 } }));
  a.diagram.nodes.push(node('s1', 'sub', 0, 0, { config: { path: 'lib/filter.lfp' } }));
  a.panel.items.push({ ...item('p1'), label: 'Voltage' });
  const b = newProgram('Beta');
  b.diagram.nodes.push(node('x', 'cmp.gt'));
  const docs = { A: a, B: b };
  const titleOf = (k: string) => ({ 'num.add': 'Add', 'cmp.gt': 'Greater Than' } as Record<string, string>)[k];

  it('finds labels, kinds by title, constants, sub paths and panel labels', () => {
    expect(findInDocs(docs, 'supply').map((r) => [r.id, r.field])).toEqual([['n1', 'label']]);
    const add = findInDocs(docs, 'add', { titleOf });
    expect(add.map((r) => r.id)).toEqual(['n1', 'n2']);
    expect(findInDocs(docs, '3.3')[0]).toMatchObject({ id: 'c1', field: 'constant' });
    expect(findInDocs(docs, 'filter')[0]).toMatchObject({ id: 's1', field: 'subprogram' });
    expect(findInDocs(docs, 'volt')[0]).toMatchObject({ target: 'panelItem', id: 'p1' });
  });
  it('searches inside structure frames and notes and across programs', () => {
    expect(findInDocs(docs, 'num.inc')[0]).toMatchObject({ id: 'm1', frame: 'n5/f1' });
    expect(findInDocs(docs, 'hello')[0]).toMatchObject({ target: 'note', id: 'note1' });
    expect(findInDocs(docs, 'greater', { titleOf })[0]).toMatchObject({ docId: 'B', docName: 'Beta' });
  });
  it('returns nothing for an empty query and honours the limit', () => {
    expect(findInDocs(docs, '  ')).toEqual([]);
    expect(findInDocs(docs, 'num', { limit: 1 })).toHaveLength(1);
  });
});

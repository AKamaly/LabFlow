import { describe, expect, it } from 'vitest';
import { diffPrograms } from './diff';
import { mergePrograms } from './merge';
import { baseDoc, item, node } from './test-fixtures';
import { parseProgram, serializeProgram } from './schema';
import type { ProgramDoc } from './types';

const clone = (d: ProgramDoc): ProgramDoc => structuredClone(d);

function withConst(): ProgramDoc {
  const d = baseDoc();
  d.diagram.nodes.push(node('c1', 'const', 10, 10, { config: { type: { k: 'f64' }, value: 3, note: 'a' } }));
  d.panel.items.push(item('p1'));
  return d;
}

describe('mergePrograms', () => {
  it('independent edits on two branches merge with zero conflicts', () => {
    const base = withConst();
    const ours = clone(base);
    ours.diagram.nodes.find((n) => n.id === 'c1')!.config.value = 7;
    ours.diagram.nodes.push(node('o1', 'num.mul', 50, 50));
    ours.name = 'Ours name';
    const theirs = clone(base);
    theirs.diagram.nodes.find((n) => n.id === 'c1')!.config.note = 'b';
    theirs.diagram.nodes.find((n) => n.id === 'n1')!.x = 300;
    theirs.diagram.nodes.push(node('t1', 'num.sub', 90, 90));
    theirs.diagram.wires.push({ id: 'w9', from: { node: 'n1', port: 'out' }, to: { node: 'n2', port: 'a' } });
    theirs.panel.items[0].label = 'Voltage';
    theirs.description = 'Their text';
    const { doc, conflicts } = mergePrograms(base, ours, theirs);
    expect(conflicts).toEqual([]);
    const c1 = doc.diagram.nodes.find((n) => n.id === 'c1')!;
    expect(c1.config).toMatchObject({ value: 7, note: 'b' });
    expect(doc.diagram.nodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n5', 'c1', 'o1', 't1']);
    expect(doc.diagram.nodes.find((n) => n.id === 'n1')!.x).toBe(300);
    expect(doc.diagram.wires.map((w) => w.id)).toEqual(['w9']);
    expect(doc.name).toBe('Ours name');
    expect(doc.description).toBe('Their text');
    expect(doc.panel.items[0].label).toBe('Voltage');
    expect(parseProgram(serializeProgram(doc)).ok).toBe(true);
  });

  it('the same constant changed both ways is one conflict keeping ours', () => {
    const base = withConst();
    const ours = clone(base);
    ours.diagram.nodes.find((n) => n.id === 'c1')!.config.value = 7;
    const theirs = clone(base);
    theirs.diagram.nodes.find((n) => n.id === 'c1')!.config.value = 9;
    const { doc, conflicts } = mergePrograms(base, ours, theirs);
    expect(conflicts).toEqual([{ path: 'diagram.nodes.c1.config.value', ours: 7, theirs: 9 }]);
    expect(doc.diagram.nodes.find((n) => n.id === 'c1')!.config.value).toBe(7);
  });

  it('both sides making the same change is not a conflict', () => {
    const base = withConst();
    const both = clone(base);
    both.diagram.nodes.find((n) => n.id === 'c1')!.config.value = 7;
    const r = mergePrograms(base, both, clone(both));
    expect(r.conflicts).toEqual([]);
    expect(diffPrograms(r.doc, both).isEmpty).toBe(true);
  });

  it('a delete on one side wins over no change, and conflicts with a change', () => {
    const base = withConst();
    const ours = clone(base);
    ours.diagram.nodes = ours.diagram.nodes.filter((n) => n.id !== 'n2');
    const theirs = clone(base);
    theirs.diagram.nodes.find((n) => n.id === 'n1')!.label = 'x';
    expect(mergePrograms(base, ours, theirs)).toMatchObject({ conflicts: [] });
    const theirs2 = clone(base);
    theirs2.diagram.nodes.find((n) => n.id === 'n2')!.label = 'edited';
    const r = mergePrograms(base, ours, theirs2);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({ path: 'diagram.nodes.n2', ours: undefined });
    expect(r.doc.diagram.nodes.some((n) => n.id === 'n2')).toBe(false);
  });

  it('merges inside structure frames', () => {
    const base = baseDoc();
    const ours = clone(base);
    ours.diagram.nodes.find((n) => n.id === 'n5')!.frames![1].diagram.nodes[0].x = 40;
    const theirs = clone(base);
    theirs.diagram.nodes.find((n) => n.id === 'n5')!.frames![1].diagram.nodes.push(node('m2'));
    const { doc, conflicts } = mergePrograms(base, ours, theirs);
    expect(conflicts).toEqual([]);
    const f1 = doc.diagram.nodes.find((n) => n.id === 'n5')!.frames![1].diagram;
    expect(f1.nodes.map((n) => [n.id, n.x])).toEqual([['m1', 40], ['m2', 0]]);
  });

  it('drops a wire whose node the other side deleted and lists it', () => {
    const base = baseDoc();
    const ours = clone(base);
    ours.diagram.nodes = ours.diagram.nodes.filter((n) => n.id !== 'n2');
    const theirs = clone(base);
    theirs.diagram.wires.push({ id: 'w1', from: { node: 'n1', port: 'out' }, to: { node: 'n2', port: 'a' } });
    const { doc, conflicts } = mergePrograms(base, ours, theirs);
    expect(doc.diagram.wires).toEqual([]);
    expect(conflicts.map((c) => c.path)).toEqual(['diagram.wires.w1']);
  });
});

import { describe, expect, it } from 'vitest';
import { applyOp } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import type { EditOp, PanelItem } from '../../shared/model/types';
import {
  containerAt, deleteOp, drawOrder, hiddenByPages, pageArea, regroupOps, resizeLayout, TAB_HEAD, withDescendants, zOrderOps,
} from './layout';

const it8 = (id: string, kind: PanelItem['kind'], box: { x: number; y: number; w: number; h: number }, props: Record<string, unknown> = {}): PanelItem => ({
  id, kind, role: 'control', label: id, showLabel: true, ...box, type: { k: 'f64' }, value: 0, props,
});
const tab = (id: string, box = { x: 0, y: 0, w: 400, h: 300 }, props: Record<string, unknown> = {}) =>
  ({ ...it8(id, 'tab', box, { items: ['A', 'B', 'C'], ...props }), type: { k: 'enum' as const, items: ['A', 'B', 'C'] } });
const ids = (list: PanelItem[]) => list.map((p) => p.id);

describe('tab pages', () => {
  const items = [
    it8('n1', 'numeric', { x: 20, y: 60, w: 96, h: 28 }, { parent: 't', page: 1 }),
    tab('t'),
    it8('n0', 'numeric', { x: 20, y: 60, w: 96, h: 28 }, { parent: 't', page: 0 }),
    it8('free', 'numeric', { x: 500, y: 20, w: 96, h: 28 }),
  ];

  it('draws a container before its contents, siblings by z then file order', () => {
    expect(ids(drawOrder(items))).toEqual(['t', 'n1', 'n0', 'free']);
    const back = items.map((p) => (p.id === 'free' ? { ...p, props: { z: -1 } } : p));
    expect(ids(drawOrder(back))).toEqual(['free', 't', 'n1', 'n0']);
  });

  it('hides the items on the pages a tab control does not show, at any depth', () => {
    const inner = tab('inner', { x: 10, y: 40, w: 300, h: 200 }, { parent: 't', page: 2 });
    const deep = it8('deep', 'numeric', { x: 20, y: 80, w: 96, h: 28 }, { parent: 'inner', page: 0 });
    const all = [...items, inner, deep];
    expect([...hiddenByPages(all, () => 0)].sort()).toEqual(['deep', 'inner', 'n1']);
    expect([...hiddenByPages(all, (t) => (t.id === 't' ? 2 : 0))].sort()).toEqual(['n0', 'n1']);
    expect([...hiddenByPages(all, (t) => (t.id === 't' ? 2 : 1))].sort()).toEqual(['deep', 'n0', 'n1']);
  });

  it('treats a missing or cyclic parent as no parent', () => {
    const orphan = it8('o', 'numeric', { x: 0, y: 0, w: 10, h: 10 }, { parent: 'gone', page: 3 });
    const a = { ...tab('a'), props: { items: ['A'], parent: 'b' } };
    const b = { ...tab('b'), props: { items: ['A'], parent: 'a' } };
    expect(hiddenByPages([orphan, a, b], () => 0).has('o')).toBe(false);
    expect(drawOrder([orphan, a, b])).toHaveLength(3);
  });

  it('finds the page under a box centre, below the caption row', () => {
    expect(pageArea({ x: 0, y: 0, w: 400, h: 300 })).toEqual({ x: 0, y: TAB_HEAD, w: 400, h: 300 - TAB_HEAD });
    expect(containerAt(items, { x: 100, y: 100, w: 40, h: 20 }, () => 2)).toEqual({ parent: 't', page: 2 });
    expect(containerAt(items, { x: 100, y: 0, w: 40, h: 10 }, () => 2)).toBeNull();   // on the captions
    expect(containerAt(items, { x: 450, y: 100, w: 40, h: 20 }, () => 0)).toBeNull();
    expect(containerAt(items, { x: 100, y: 100, w: 40, h: 20 }, () => 0, new Set(['t']))).toBeNull();
  });

  it('puts a moved item on the page it lands on, and takes it off when it leaves', () => {
    const moved = items.map((p) => (p.id === 'free' ? { ...p, x: 100, y: 100 } : p));
    expect(regroupOps(moved, ['free'], () => 1)).toEqual([{ op: 'updatePanelItem', id: 'free', patch: { props: { parent: 't', page: 1 } } }]);
    const out = items.map((p) => (p.id === 'n0' ? { ...p, x: 600 } : p));
    expect(regroupOps(out, ['n0'], () => 0)).toEqual([{ op: 'updatePanelItem', id: 'n0', patch: { props: {} } }]);
    // Its tab control moved with it: it stays where it is.
    expect(regroupOps(items, ['t', 'n0'], () => 1)).toEqual([]);
  });

  it('deletes the contents of a deleted tab control', () => {
    expect(deleteOp(items, ['t'])).toEqual({ op: 'deletePanelItems', ids: ['n1', 't', 'n0'] });
    expect([...withDescendants(items, ['free'])]).toEqual(['free']);
  });
});

describe('drawing order', () => {
  const items = [it8('a', 'numeric', { x: 0, y: 0, w: 8, h: 8 }), it8('b', 'numeric', { x: 0, y: 0, w: 8, h: 8 }, { z: 2 }),
    it8('c', 'numeric', { x: 0, y: 0, w: 8, h: 8 })];
  const apply = (list: PanelItem[], ops: EditOp[]) => {
    let doc = newProgram('z');
    doc = { ...doc, panel: { ...doc.panel, items: list } };
    for (const op of ops) doc = applyOp(doc, op);
    return doc.panel.items;
  };

  it('brings items to the front and sends them to the back', () => {
    const front = apply(items, zOrderOps(items, ['a'], 'front'));
    expect(ids(drawOrder(front))).toEqual(['c', 'b', 'a']);
    const back = apply(items, zOrderOps(items, ['b'], 'back'));
    expect(ids(drawOrder(back))).toEqual(['b', 'a', 'c']);
    expect(zOrderOps([items[0]], ['a'], 'front')).toEqual([]);
  });

  it('keeps contents in front of their tab control whatever their z', () => {
    const list = [tab('t'), it8('in', 'numeric', { x: 10, y: 40, w: 8, h: 8 }, { parent: 't', z: -5 })];
    expect(ids(drawOrder(list))).toEqual(['t', 'in']);
  });
});

describe('panel resize during a run', () => {
  const design = { w: 400, h: 300 };
  const bigger = { w: 500, h: 360 };

  it('leaves everything in place with no mode or no change', () => {
    const items = [it8('a', 'numeric', { x: 10, y: 10, w: 80, h: 20 }, { anchorX: 'right' })];
    expect(resizeLayout(items, design, bigger, undefined).get('a')).toEqual({ x: 10, y: 10, w: 80, h: 20 });
    expect(resizeLayout(items, design, design, 'anchor').get('a')).toEqual({ x: 10, y: 10, w: 80, h: 20 });
  });

  it('follows anchors', () => {
    const items = [
      it8('tl', 'numeric', { x: 10, y: 10, w: 80, h: 20 }),
      it8('br', 'numeric', { x: 300, y: 260, w: 80, h: 20 }, { anchorX: 'right', anchorY: 'bottom' }),
      it8('wide', 'numeric', { x: 10, y: 100, w: 380, h: 40 }, { anchorX: 'stretch', anchorY: 'center' }),
    ];
    const out = resizeLayout(items, design, bigger, 'anchor');
    expect(out.get('tl')).toEqual({ x: 10, y: 10, w: 80, h: 20 });
    expect(out.get('br')).toEqual({ x: 400, y: 320, w: 80, h: 20 });
    expect(out.get('wide')).toEqual({ x: 10, y: 130, w: 480, h: 40 });
    // Smaller than drawn: nothing goes past the left edge or below the smallest size.
    const tiny = resizeLayout(items, design, { w: 30, h: 100 }, 'anchor');
    expect(tiny.get('br')!.x).toBe(0);
    expect(tiny.get('wide')!.w).toBe(16);
  });

  it('grows the scale-with-pane item and moves the items right of and below it', () => {
    const items = [
      it8('graph', 'chart', { x: 10, y: 10, w: 300, h: 200 }, { scaleWithPane: true }),
      it8('side', 'numeric', { x: 320, y: 10, w: 60, h: 20 }),
      it8('under', 'numeric', { x: 10, y: 220, w: 60, h: 20 }),
      it8('beside', 'numeric', { x: 200, y: 220, w: 60, h: 20 }),
    ];
    const out = resizeLayout(items, design, bigger, 'anchor');
    expect(out.get('graph')).toEqual({ x: 10, y: 10, w: 400, h: 260 });
    expect(out.get('side')).toEqual({ x: 420, y: 10, w: 60, h: 20 });
    expect(out.get('under')).toEqual({ x: 10, y: 280, w: 60, h: 20 });
    expect(out.get('beside')).toEqual({ x: 200, y: 280, w: 60, h: 20 });
  });

  it('moves tab contents with their tab and anchors them to its growth', () => {
    const items = [
      tab('t', { x: 0, y: 0, w: 400, h: 300 }, { anchorX: 'stretch', anchorY: 'bottom' }),
      it8('right', 'numeric', { x: 300, y: 60, w: 80, h: 20 }, { parent: 't', page: 0, anchorX: 'right' }),
      it8('plain', 'numeric', { x: 20, y: 60, w: 80, h: 20 }, { parent: 't', page: 0 }),
    ];
    const out = resizeLayout(items, design, bigger, 'anchor');
    expect(out.get('t')).toEqual({ x: 0, y: 60, w: 500, h: 300 });
    expect(out.get('right')).toEqual({ x: 400, y: 120, w: 80, h: 20 });
    expect(out.get('plain')).toEqual({ x: 20, y: 120, w: 80, h: 20 });
  });

  it('scales every item in scale mode', () => {
    const items = [it8('a', 'numeric', { x: 100, y: 100, w: 100, h: 20 })];
    expect(resizeLayout(items, design, { w: 800, h: 600 }, 'scale').get('a')).toEqual({ x: 200, y: 200, w: 200, h: 40 });
  });
});

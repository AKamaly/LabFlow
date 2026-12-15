import { describe, expect, it } from 'vitest';
import { newProgram } from '../../shared/model/schema';
import { applyOp } from '../../shared/model/apply';
import { CONTROL_ENTRIES, controlEntryId, parseControlEntryId } from '../palette/catalog';
import { addPanelItemOp, alignBoxes, distributeBoxes, makeCurrentValuesDefaultOps, nextTerminalSlot } from './ops';

let n = 0;
const ids = () => String(++n);

describe('addPanelItemOp', () => {
  it('places control terminals at x=40 and indicators at x=640, stepping y by 48', () => {
    let doc = newProgram('t');
    for (const [kind, role] of [['numeric', 'control'], ['slider', 'control'], ['led', 'indicator']] as const) {
      doc = applyOp(doc, addPanelItemOp(doc, kind, role, { x: 13, y: 21 }, ids));
    }
    const terms = doc.diagram.nodes.filter((x) => x.kind === 'terminal');
    expect(terms.map((t) => [t.x, t.y])).toEqual([[40, 48], [40, 96], [640, 48]]);
    expect(doc.panel.items[0]).toMatchObject({ kind: 'numeric', x: 16, y: 24, label: 'Numeric', role: 'control' });
    expect(nextTerminalSlot(doc, 'control')).toEqual({ x: 40, y: 144 });
  });

  it('refuses a button indicator', () => {
    expect(() => addPanelItemOp(newProgram('t'), 'button', 'indicator', { x: 0, y: 0 })).toThrow('A button can only be a control');
  });

  it('numbers duplicate labels', () => {
    let doc = newProgram('t');
    doc = applyOp(doc, addPanelItemOp(doc, 'numeric', 'control', { x: 0, y: 0 }, ids));
    doc = applyOp(doc, addPanelItemOp(doc, 'numeric', 'control', { x: 0, y: 0 }, ids));
    expect(doc.panel.items.map((p) => p.label)).toEqual(['Numeric', 'Numeric 2']);
  });
});

describe('layout', () => {
  const b = (id: string, x: number, y: number, w = 40, h = 20) => ({ id, x, y, w, h });
  it('aligns to the first item', () => {
    expect(alignBoxes([b('a', 16, 8), b('b', 80, 40)], 'left')).toEqual([{ id: 'b', x: 16, y: 40 }]);
    expect(alignBoxes([b('a', 16, 8), b('b', 80, 40)], 'top')).toEqual([{ id: 'b', x: 80, y: 8 }]);
    expect(alignBoxes([b('a', 16, 8, 80), b('b', 80, 40, 40)], 'center')).toEqual([{ id: 'b', x: 40, y: 40 }]);
  });
  it('distributes the middle items evenly', () => {
    const moves = distributeBoxes([b('a', 0, 0), b('b', 16, 0), b('c', 200, 0)], 'horizontal');
    expect(moves).toEqual([{ id: 'b', x: 104, y: 0 }]);
  });
});

describe('makeCurrentValuesDefaultOps', () => {
  it('emits one op per changed control', () => {
    let doc = newProgram('t');
    doc = applyOp(doc, addPanelItemOp(doc, 'numeric', 'control', { x: 0, y: 0 }, ids));
    doc = applyOp(doc, addPanelItemOp(doc, 'numeric', 'control', { x: 0, y: 40 }, ids));
    doc = applyOp(doc, addPanelItemOp(doc, 'led', 'indicator', { x: 0, y: 80 }, ids));
    const [a, b2, led] = doc.panel.items;
    const ops = makeCurrentValuesDefaultOps(doc, { [a.id]: 5, [b2.id]: 0, [led.id]: true });
    expect(ops).toEqual([{ op: 'updatePanelItem', id: a.id, patch: { value: 5 } }]);
  });
});

describe('palette variants', () => {
  it('round-trips variant entry ids and places the variant', () => {
    expect(controlEntryId({ kind: 'slider', role: 'control', variant: 'vertical' })).toBe('control:slider:control:vertical');
    expect(parseControlEntryId('control:slider:control:vertical')).toEqual({ kind: 'slider', role: 'control', variant: 'vertical' });
    expect(parseControlEntryId('control:slider:control')).toEqual({ kind: 'slider', role: 'control' });
    expect(new Set(CONTROL_ENTRIES.map(controlEntryId)).size).toBe(CONTROL_ENTRIES.length);
    for (const e of CONTROL_ENTRIES) {
      const parsed = parseControlEntryId(controlEntryId(e))!;
      expect(() => addPanelItemOp(newProgram('t'), parsed.kind, parsed.role, { x: 0, y: 0 }, ids, parsed.variant), controlEntryId(e)).not.toThrow();
    }
    const doc = newProgram('t');
    const op = addPanelItemOp(doc, 'label', 'indicator', { x: 0, y: 0 }, ids, 'roundRect');
    expect(op.op === 'addPanelItem' && op.item).toMatchObject({ label: 'Rounded Rectangle', props: { shape: 'roundRect' } });
  });
});

// A sample composite: the dual readout. Two numeric children, one record value {a, b}.
// - valueChange: from outside, the record is spread over the two children. From the face, the two children
//   are bundled into the record, which becomes the reported value.
// - resize: the two children share the width, with an 8 px gap.
import type { DiagramNode, PanelItem, Wire } from '../../../shared/model/types';
import { panelItemDefaults } from '../defaults';
import { newControl, type ControlDoc } from './control-file';

const F64 = { k: 'f64' } as const;

export function dualReadout(): ControlDoc {
  const doc = newControl('Dual Readout', { k: 'record', fields: [{ name: 'a', type: F64 }, { name: 'b', type: F64 }] });
  doc.description = 'Two numbers side by side that report one record.';
  doc.panel = { width: 248, height: 56, items: [] };
  const face = (id: string, label: string, x: number): PanelItem => ({
    ...panelItemDefaults('numeric', 'control'), id, kind: 'numeric', label, x, y: 24, w: 112, h: 28,
    props: { format: '%.3f', unit: 'V' },
  });
  doc.panel.items = [face('pa', 'A', 8), face('pb', 'B', 128)];

  const nodes: DiagramNode[] = [];
  const wires: Wire[] = [];
  let y = 0;
  const node = (id: string, kind: string, config: Record<string, unknown> = {}, label?: string): string => {
    nodes.push({ id, kind, x: (nodes.length % 4) * 160, y: (y += 24), config, ...(label ? { label } : {}) });
    return id;
  };
  const wire = (from: string, fromPort: string, to: string, toPort: string) =>
    wires.push({ id: `w${wires.length + 1}`, from: { node: from, port: fromPort }, to: { node: to, port: toPort } });
  const konst = (id: string, v: number) => node(id, 'const', { type: F64, value: v });

  // valueChange
  node('ev1', 'ctl.event', { event: 'valueChange' });
  node('ga', 'ctl.get', { item: 'pa' });
  node('gb', 'ctl.get', { item: 'pb' });
  node('bun', 'rec.bundle', { fields: [{ name: 'a', type: F64 }, { name: 'b', type: F64 }] });
  node('sel', 'cmp.select');
  node('ub', 'rec.unbundle', { names: ['a', 'b'], fields: [{ name: 'a', type: F64 }, { name: 'b', type: F64 }] });
  node('seta', 'ctl.set', { target: 'pa' });
  node('setb', 'ctl.set', { target: 'pb' });
  node('setv', 'ctl.set', { target: '@value' });
  wire('ga', 'value', 'bun', 'a'); wire('gb', 'value', 'bun', 'b');
  wire('ev1', 'fromFace', 'sel', 's'); wire('bun', 'rec', 'sel', 't'); wire('ev1', 'value', 'sel', 'f');
  wire('sel', 'value', 'ub', 'rec');
  wire('ub', 'a', 'seta', 'value'); wire('ub', 'b', 'setb', 'value'); wire('sel', 'value', 'setv', 'value');

  // resize: half = (w - 24) / 2, A at x 8, B at x half + 16
  node('ev2', 'ctl.event', { event: 'resize' });
  konst('c24', 24); konst('c2', 2); konst('c8', 8); konst('c16', 16);
  node('sub', 'num.sub'); node('div', 'num.div'); node('add', 'num.add');
  node('placea', 'ctl.place', { item: 'pa' });
  node('placeb', 'ctl.place', { item: 'pb' });
  wire('ev2', 'w', 'sub', 'a'); wire('c24', 'value', 'sub', 'b');
  wire('sub', 'value', 'div', 'a'); wire('c2', 'value', 'div', 'b');
  wire('div', 'value', 'add', 'a'); wire('c16', 'value', 'add', 'b');
  wire('c8', 'value', 'placea', 'x'); wire('div', 'value', 'placea', 'w');
  wire('add', 'value', 'placeb', 'x'); wire('div', 'value', 'placeb', 'w');

  doc.diagram = { nodes, wires, notes: [] };
  return doc;
}

/**
 * What File > New Control writes: one numeric face item that shows the control's value, and a valueChange handler
 * that copies an outside value onto the face and a face edit back to the value. A starting point to edit.
 */
export function starterControl(name: string): ControlDoc {
  const doc = newControl(name, F64);
  doc.description = 'A number on a face. Edit the face and handlers to make it your own.';
  doc.panel = { width: 160, height: 56, items: [{
    ...panelItemDefaults('numeric', 'control'), id: 'num', kind: 'numeric', label: name, x: 8, y: 24, w: 144, h: 28,
  }] };
  doc.diagram = {
    nodes: [
      { id: 'ev', kind: 'ctl.event', x: 0, y: 0, config: { event: 'valueChange' } },
      { id: 'get', kind: 'ctl.get', x: 0, y: 80, config: { item: 'num' } },
      { id: 'sel', kind: 'cmp.select', x: 160, y: 40, config: {} },
      { id: 'setFace', kind: 'ctl.set', x: 320, y: 0, config: { target: 'num' } },
      { id: 'setValue', kind: 'ctl.set', x: 320, y: 80, config: { target: '@value' } },
    ],
    wires: [
      { id: 'w1', from: { node: 'ev', port: 'fromFace' }, to: { node: 'sel', port: 's' } },
      { id: 'w2', from: { node: 'get', port: 'value' }, to: { node: 'sel', port: 't' } },
      { id: 'w3', from: { node: 'ev', port: 'value' }, to: { node: 'sel', port: 'f' } },
      { id: 'w4', from: { node: 'sel', port: 'value' }, to: { node: 'setFace', port: 'value' } },
      { id: 'w5', from: { node: 'sel', port: 'value' }, to: { node: 'setValue', port: 'value' } },
    ],
    notes: [],
  };
  return doc;
}

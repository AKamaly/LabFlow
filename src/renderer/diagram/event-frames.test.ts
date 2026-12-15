import { describe, expect, it } from 'vitest';
import { applyOp } from '../../shared/model/apply';
import { parseProgram, serializeProgram } from '../../shared/model/schema';
import type { PanelItem, ProgramDoc } from '../../shared/model/types';
import { newStructure } from './create';
import { eventDataPorts, eventFrameRows, eventTypesFor } from './event-frames';

const item = (id: string, role: 'control' | 'indicator', kind: PanelItem['kind'], k: 'f64' | 'string' | 'bool'): PanelItem =>
  ({ id, kind, role, label: id.toUpperCase(), showLabel: true, x: 0, y: 0, w: 80, h: 24, type: { k }, value: 0, props: {} });
const items = new Map([item('speed', 'control', 'numeric', 'f64'), item('name', 'control', 'text', 'string'), item('lamp', 'indicator', 'led', 'bool')]
  .map((i) => [i.id, i]));

describe('event structure frames in the editor', () => {
  it('shows "<item> : <event>" rows and the timeout', () => {
    expect(eventFrameRows({ events: [{ source: 'speed', type: 'valueChange' }, { source: 'panel', type: 'panelClose' }] }, items))
      .toEqual(['SPEED : Value Change', 'Panel : Panel Close']);
    expect(eventFrameRows({ isTimeout: true, events: [] }, items)).toEqual(['Timeout']);
    expect(eventFrameRows({ events: [] }, items)).toEqual(['(no events)']);
  });

  it('offers value change for controls only, and panel close for the panel only', () => {
    expect(eventTypesFor('speed', items)).toEqual(['valueChange', 'mouseDown', 'keyDown']);
    expect(eventTypesFor('lamp', items)).toEqual(['mouseDown', 'keyDown']);
    expect(eventTypesFor('panel', items)).toEqual(['panelClose', 'mouseDown', 'keyDown']);
  });

  it('types old/new from the items, and leaves them untyped when the types differ', () => {
    const one = eventDataPorts({ events: [{ source: 'speed', type: 'valueChange' }, { source: 'speed', type: 'keyDown' }] }, items);
    expect(one.map((p) => p.id)).toEqual(['source', 'type', 'old', 'new', 'key']);
    expect(one.find((p) => p.id === 'new')?.type).toEqual({ k: 'f64' });
    const mixed = eventDataPorts({ events: [{ source: 'speed', type: 'valueChange' }, { source: 'name', type: 'valueChange' }] }, items);
    expect(mixed.find((p) => p.id === 'new')?.type).toBeUndefined();
    expect(eventDataPorts({ isTimeout: true, events: [] }, items).map((p) => p.id)).toEqual(['source', 'type']);
  });

  it('a new event structure, Edit Events and save keep the frame events', () => {
    const doc: ProgramDoc = { format: 'labflow.program', version: 1, id: 'x', name: 'x', description: '',
      panel: { width: 400, height: 300, items: [...items.values()] }, diagram: { nodes: [newStructure('event', 'E', 0, 0)], wires: [], notes: [] },
      connector: { inputs: [], outputs: [] }, icon: { text: 'x', glyph: 'none' } };
    const edited = applyOp(doc, { op: 'setFrameEvents', frame: '', node: 'E', frameId: 'f0', events: [{ source: 'speed', type: 'valueChange' }], isTimeout: false });
    const back = parseProgram(serializeProgram(edited));
    expect(back.ok && back.doc.diagram.nodes[0].frames![0]).toMatchObject({ id: 'f0', events: [{ source: 'speed', type: 'valueChange' }] });
    expect(back.ok && back.doc.diagram.nodes[0].frames![0].isTimeout).toBeUndefined();
  });
});

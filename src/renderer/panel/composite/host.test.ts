import { describe, expect, it } from 'vitest';
import { newControl, parseControl, serializeControl } from './control-file';
import { CompositeHost } from './host';
import { dualReadout } from './samples';

describe('dual readout composite', () => {
  it('spreads a record written from outside over its two children', () => {
    const h = new CompositeHost(dualReadout());
    const reports: unknown[] = [];
    h.onReport = (v) => reports.push(v);
    h.init();
    const s = h.setValue({ a: 1.5, b: -2 });
    expect(s.children).toMatchObject({ pa: 1.5, pb: -2 });
    expect(s.value).toEqual({ a: 1.5, b: -2 });
    expect(reports).toEqual([]);   // no echo back for a write from outside
    expect(s.errors).toEqual([]);
  });

  it('reports one record value when a child is edited', () => {
    const h = new CompositeHost(dualReadout());
    const reports: unknown[] = [];
    h.onReport = (v) => reports.push(v);
    h.init();
    h.setValue({ a: 1, b: 2 });
    const s = h.setChild('pb', 7);
    expect(reports).toEqual([{ a: 1, b: 7 }]);
    expect(s.value).toEqual({ a: 1, b: 7 });
    expect(s.children).toMatchObject({ pa: 1, pb: 7 });
  });

  it('resize relays out its children', () => {
    const h = new CompositeHost(dualReadout());
    let s = h.init();
    expect(s.rects['pa']).toMatchObject({ x: 8, w: 112 });   // 248 wide: half = 112
    s = h.resize(400, 56);
    expect(s.rects['pa']).toMatchObject({ x: 8, w: 188 });
    expect(s.rects['pb']).toMatchObject({ x: 204, w: 188 });
    s = h.resize(120, 56);
    expect(s.rects['pa'].w).toBe(48);
    expect(s.rects['pb'].x).toBe(64);
    expect(s.errors).toEqual([]);
  });

  it('keeps the design size for children a handler does not place', () => {
    const doc = dualReadout();
    doc.diagram.nodes = doc.diagram.nodes.filter((n) => n.id !== 'placeb');
    doc.diagram.wires = doc.diagram.wires.filter((w) => w.to.node !== 'placeb');
    const s = new CompositeHost(doc).resize(400, 56);
    expect(s.rects['pb']).toEqual({ x: 128, y: 24, w: 112, h: 28 });
  });
});

describe('handler errors', () => {
  it('shows a missing wire on the face and keeps running', () => {
    const doc = dualReadout();
    doc.diagram.wires = doc.diagram.wires.filter((w) => !(w.to.node === 'sub' && w.to.port === 'b'));
    const s = new CompositeHost(doc).resize(300, 56);
    expect(s.errors.join(' ')).toMatch(/needs a wire/);
  });

  it('refuses nodes with side effects', () => {
    const doc = dualReadout();
    doc.diagram.nodes.push({ id: 'bad', kind: 'file.readText', x: 0, y: 0, config: {} });
    doc.diagram.wires.push({ id: 'wbad', from: { node: 'bad', port: 'text' }, to: { node: 'setv', port: 'value' } });
    doc.diagram.wires = doc.diagram.wires.filter((w) => !(w.to.node === 'setv' && w.id !== 'wbad'));
    const s = new CompositeHost(doc).setValue({ a: 0, b: 0 });
    expect(s.errors.join(' ')).toMatch(/file\.readText/);
  });
});

describe('.lfcontrol file', () => {
  it('round-trips', () => {
    const doc = dualReadout();
    const text = serializeControl(doc);
    const r = parseControl(text);
    expect(r.ok).toBe(true);
    if (r.ok) expect(serializeControl(r.doc)).toBe(text);
  });

  it('refuses a program file, a newer format and corrupt text', () => {
    expect(parseControl('{"format":"labflow.program","version":1}')).toEqual({ ok: false, error: 'This file is not a LabFlow control.' });
    const newer = JSON.stringify({ ...JSON.parse(serializeControl(dualReadout())), version: 2 });
    expect(parseControl(newer)).toMatchObject({ ok: false, error: expect.stringContaining('newer LabFlow') });
    expect(parseControl('{\n"format": ')).toMatchObject({ ok: false, error: expect.stringContaining('line 2') });
  });

  it('refuses a handler that points at a child that is not on the face', () => {
    const doc = dualReadout();
    doc.diagram.nodes.find((n) => n.id === 'seta')!.config['target'] = 'nope';
    const r = parseControl(serializeControl(doc));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('"nope"') });
  });

  it('refuses structures in handlers', () => {
    const doc = newControl('X', { k: 'f64' });
    doc.diagram.nodes.push({ id: 'l', kind: 'loop.for', x: 0, y: 0, config: {}, frames: [{ id: 'f0', diagram: { nodes: [], wires: [], notes: [] } }] });
    expect(parseControl(serializeControl(doc))).toMatchObject({ ok: false, error: expect.stringContaining('cannot use structures') });
  });
});

describe('composite on the panel', () => {
  it('adds an item typed by the file, with its terminal, and survives a save', async () => {
    const { addCompositeItemOp } = await import('../ops');
    const { applyOp } = await import('../../../shared/model/apply');
    const { newProgram, parseProgram, serializeProgram } = await import('../../../shared/model/schema');
    const { projectControlEntries, parseCompositeEntryId, controlEntryId } = await import('../../palette/catalog');
    const ctl = dualReadout();
    const prog = newProgram('Host');
    const op = addCompositeItemOp(prog, ctl, 'controls/dual.lfcontrol', 'indicator', { x: 13, y: 21 }, () => 'z');
    const next = applyOp(prog, op);
    const item = next.panel.items[0];
    expect(item).toMatchObject({ kind: 'composite', role: 'indicator', label: 'Dual Readout', x: 16, y: 24, w: 248, h: 56 });
    expect(item.type).toEqual(ctl.valueType);
    expect(item.props).toEqual({ path: 'controls/dual.lfcontrol' });
    expect(next.diagram.nodes.some((n) => n.kind === 'terminal' && n.config['item'] === item.id)).toBe(true);
    const back = parseProgram(serializeProgram(next));
    expect(back.ok).toBe(true);
    // Palette entries round-trip through the drag id.
    const entries = projectControlEntries([{ path: 'controls/dual.lfcontrol', name: 'Dual Readout' }]);
    expect(entries.map((e) => e.group)).toEqual(['Project', 'Project']);
    expect(parseCompositeEntryId(controlEntryId(entries[1]))).toEqual({ path: 'controls/dual.lfcontrol', role: 'indicator' });
  });
});

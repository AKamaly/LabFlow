import { describe, expect, it } from 'vitest';
import type { ProgramDoc } from './types';
import { newProgram, parseProgram, parseProject, serializeProgram, serializeProject } from './schema';

function sample(): ProgramDoc {
  const doc = newProgram('Sample');
  doc.panel.items.push(
    { id: 'p1', kind: 'numeric', role: 'control', label: 'a', showLabel: true, x: 8, y: 8, w: 80, h: 24,
      type: { k: 'f64' }, value: 2, props: { min: 0, max: 10 } },
    { id: 'p2', kind: 'numeric', role: 'indicator', label: 'sum', showLabel: true, x: 8, y: 48, w: 80, h: 24,
      type: { k: 'f64' }, value: 0, props: {} },
  );
  doc.diagram.nodes.push(
    { id: 'n1', kind: 'terminal', x: 0, y: 0, config: { item: 'p1' } },
    { id: 'n2', kind: 'terminal', x: 200, y: 0, config: { item: 'p2' } },
    { id: 'n3', kind: 'loop.for', x: 50, y: 100, w: 300, h: 200,
      config: { tunnels: [{ id: 't1', dir: 'in', mode: 'value' }], shifts: [] },
      frames: [{ id: 'f0', diagram: { nodes: [{ id: 'm1', kind: 'num.inc', x: 10, y: 10, config: {} }],
        wires: [{ id: 'iw1', from: { node: '@in', port: 'tun:t1' }, to: { node: 'm1', port: 'x' } }], notes: [] } }] },
  );
  doc.diagram.wires.push({ id: 'w1', from: { node: 'n1', port: 'value' }, to: { node: 'n2', port: 'value' } });
  doc.connector.inputs.push('p1');
  doc.connector.outputs.push('p2');
  return doc;
}

describe('program schema', () => {
  it('round-trips byte for byte', () => {
    const t = serializeProgram(newProgram('A'));
    expect(serializeProgram((parseProgram(t) as any).doc)).toBe(t);
  });
  it('refuses newer format', () => {
    const r = parseProgram(JSON.stringify({ ...newProgram('A'), version: 2 }));
    expect(r).toEqual({ ok: false, error: 'This program was saved by a newer LabFlow (format 2). Update LabFlow to open it.' });
  });
  it('refuses corrupt JSON with line and column', () => {
    const r = parseProgram('{\n "format": ');
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/^This file is not a valid LabFlow program: .* \(line 2, column \d+\)$/);
  });
  it('refuses a wire to a missing node', () => {
    const doc = sample();
    doc.diagram.wires.push({ id: 'w2', from: { node: 'n1', port: 'value' }, to: { node: 'nope', port: 'x' } });
    const t = JSON.stringify(doc);
    const r = parseProgram(t);
    expect(r.ok).toBe(false);
    expect((r as any).error).toContain('nope');
  });

  // Extra coverage beyond the brief.
  it('round-trips a program with panel items, structures and frames', () => {
    const doc = sample();
    const t = serializeProgram(doc);
    const r = parseProgram(t);
    expect(r.ok).toBe(true);
    expect((r as any).doc).toEqual(doc);
    expect(serializeProgram((r as any).doc)).toBe(t);
  });
  it('serializes with 2-space indent, a fixed key order and a trailing newline', () => {
    const doc = newProgram('A');
    const shuffled = JSON.parse(JSON.stringify(doc), (_k, v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v);
    const t = serializeProgram(doc);
    expect(serializeProgram(shuffled)).toBe(t);
    expect(t.endsWith('}\n')).toBe(true);
    expect(t.split('\n')[1]).toBe('  "format": "labflow.program",');
  });
  it('accepts @in and @out wires only inside frames', () => {
    const doc = sample();
    doc.diagram.wires.push({ id: 'w3', from: { node: '@in', port: 'i' }, to: { node: 'n2', port: 'value' } });
    expect(parseProgram(JSON.stringify(doc)).ok).toBe(false);
  });
  it('refuses a terminal whose panel item is missing', () => {
    const doc = sample();
    doc.diagram.nodes.push({ id: 'n9', kind: 'terminal', x: 0, y: 0, config: { item: 'ghost' } });
    const r = parseProgram(JSON.stringify(doc));
    expect(r.ok).toBe(false);
    expect((r as any).error).toContain('ghost');
  });
  it('refuses a connector id that is not a panel item', () => {
    const doc = sample();
    doc.connector.outputs.push('ghost');
    expect(parseProgram(JSON.stringify(doc)).ok).toBe(false);
  });
  it('refuses a wire to a missing node inside a frame', () => {
    const doc = sample();
    doc.diagram.nodes[2].frames![0].diagram.wires.push({ id: 'iw2', from: { node: 'n1', port: 'value' }, to: { node: 'm1', port: 'x' } });
    expect(parseProgram(JSON.stringify(doc)).ok).toBe(false);
  });
  it('refuses a file that is not a program', () => {
    expect(parseProgram('{"format":"something.else","version":1}')).toEqual({ ok: false, error: 'This file is not a LabFlow program.' });
    expect(parseProgram('[]').ok).toBe(false);
  });
  it('refuses a bad data type with the field path', () => {
    const doc = sample() as any;
    doc.panel.items[0].type = { k: 'float' };
    const r = parseProgram(JSON.stringify(doc));
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/^This file is not a valid LabFlow program: panel\.items\.0\.type/);
  });
  it('newProgram gives an empty program with a unique id', () => {
    const a = newProgram('A');
    expect(a).toMatchObject({ format: 'labflow.program', version: 1, name: 'A', description: '',
      diagram: { nodes: [], wires: [], notes: [] }, connector: { inputs: [], outputs: [] } });
    expect(newProgram('A').id).not.toBe(a.id);
  });
});

describe('project schema', () => {
  const project = { format: 'labflow.project' as const, version: 1 as const, name: 'Bench',
    programs: ['a.lfp', 'sub/b.lfp'], instruments: [{ alias: 'dmm', resource: 'SIM::DMM' }] };
  it('round-trips', () => {
    const t = serializeProject(project);
    const r = parseProject(t);
    expect(r).toEqual({ ok: true, doc: project });
    expect(serializeProject((r as any).doc)).toBe(t);
  });
  it('refuses newer format', () => {
    expect(parseProject(JSON.stringify({ ...project, version: 3 }))).toEqual({ ok: false,
      error: 'This project was saved by a newer LabFlow (format 3). Update LabFlow to open it.' });
  });
  it('refuses corrupt JSON with line and column', () => {
    const r = parseProject('{\n\n  "name": x');
    expect((r as any).error).toMatch(/^This file is not a valid LabFlow project: .* \(line 3, column \d+\)$/);
  });
  it('refuses duplicate aliases', () => {
    const r = parseProject(JSON.stringify({ ...project, instruments: [...project.instruments, { alias: 'dmm', resource: 'SIM::PSU' }] }));
    expect(r.ok).toBe(false);
  });
});

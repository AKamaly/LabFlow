import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: { handle: () => undefined }, dialog: {} }));
import { registerAll } from '../engine/nodes';
import { NodeRegistry } from '../engine/registry';
import { ProgramBuilder } from '../engine/test-fixtures';
import { readPackedLibManifest } from '../engine/packlib/library';
import { parseClass, serializeClass } from '../shared/model/classdoc';
import { parseProgram, serializeProgram, serializeProject } from '../shared/model/schema';
import type { ProjectDoc } from '../shared/model/types';
import { classService } from './class-ipc';

const reg = new NodeRegistry();
registerAll(reg);

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-cls-'));
  let project: { doc: ProjectDoc; path: string } = {
    path: path.join(dir, 'Shapes.lfproj'), doc: { format: 'labflow.project', version: 1, name: 'Shapes', programs: [], instruments: [] },
  };
  fs.writeFileSync(project.path, serializeProject(project.doc));
  const svc = classService({
    registry: reg, project: () => project,
    setProject: async (doc) => {
      project = { ...project, doc };
      fs.writeFileSync(project.path, serializeProject(doc));
      return doc;
    },
  });
  return { dir, svc, project: () => project };
}

describe('classes in the shell', () => {
  it('New Class writes the file and lists it in the project; read gives the parent chain', async () => {
    const { dir, svc, project } = setup();
    const shape = await svc.create(path.join(dir, 'Shape'));
    expect(shape).toMatchObject({ path: path.join(dir, 'Shape.lfclass'), doc: { name: 'Shape', parent: null }, ancestors: [] });
    expect(project().doc.programs).toEqual(['Shape.lfclass']);
    const sq = await svc.create(path.join(dir, 'Square.lfclass'));
    await svc.save(sq.path, { ...sq.doc, parent: 'Shape.lfclass', fields: [{ name: 'side', type: { k: 'f64' }, private: true }] });
    expect((await svc.read(sq.path)).ancestors.map((a) => a.name)).toEqual(['Shape']);
    await expect(svc.save(sq.path, { ...sq.doc, fields: [{ name: '1bad', type: { k: 'f64' }, private: true }] })).rejects.toThrow();
    fs.writeFileSync(path.join(dir, 'Loop.lfclass'), serializeClass({ ...shape.doc, name: 'Loop', parent: 'Loop.lfclass' }));
    await expect(svc.read(path.join(dir, 'Loop.lfclass'))).rejects.toThrow(/inherits from itself/);
  });

  it('New Method writes a method program and Override copies the parent connector', async () => {
    const { dir, svc } = setup();
    const shape = await svc.create(path.join(dir, 'Shape'));
    const m = await svc.newMethod(shape.path, shape.doc, 'Area', false);
    expect(m.methodPath).toBe(path.join(dir, 'shape.area.lfp'));
    expect(m.doc.methods).toEqual([{ name: 'Area', path: 'shape.area.lfp', dynamic: false, scope: 'public' }]);
    expect(parseClass(fs.readFileSync(shape.path, 'utf8'))).toMatchObject({ ok: true, doc: { methods: [{ name: 'Area' }] } });
    // The parent's method becomes dynamic and gains an output; the override copies it.
    const prog = parseProgram(fs.readFileSync(m.methodPath, 'utf8'));
    if (!prog.ok) throw new Error(prog.error);
    const withOut = { ...prog.doc, panel: { ...prog.doc.panel, items: [...prog.doc.panel.items,
      { id: 'area', kind: 'numeric' as const, role: 'indicator' as const, label: 'area', showLabel: true, x: 0, y: 0, w: 80, h: 24, type: { k: 'f64' as const }, value: 0, props: {} }] },
    connector: { ...prog.doc.connector, outputs: [...prog.doc.connector.outputs, 'area'] } };
    fs.writeFileSync(m.methodPath, serializeProgram(withOut));
    await svc.save(shape.path, { ...m.doc, methods: [{ ...m.doc.methods[0], dynamic: true }] });
    await expect(svc.newMethod(shape.path, m.doc, 'Area', false)).rejects.toThrow(/already has a method named Area/);

    const sq = await svc.create(path.join(dir, 'Square'));
    const child = { ...sq.doc, parent: 'Shape.lfclass' };
    await expect(svc.newMethod(sq.path, child, 'Perimeter', true)).rejects.toThrow(/No parent of Square has a dynamic method named Perimeter/);
    const o = await svc.newMethod(sq.path, child, 'Area', true);
    expect(o.doc.methods).toEqual([{ name: 'Area', path: 'square.area.lfp', dynamic: true, scope: 'public' }]);
    const op = parseProgram(fs.readFileSync(o.methodPath, 'utf8'));
    expect(op.ok && op.doc.connector.outputs).toEqual(['objOut', 'area']);
    expect(op.ok && op.doc.panel.items.find((i) => i.id === 'obj')?.type).toEqual({ k: 'object', class: sq.path });

    const tree = await svc.tree();
    expect(tree.classes).toEqual([
      { rel: 'Shape.lfclass', name: 'Shape', methods: [{ name: 'Area', path: 'shape.area.lfp', dynamic: true }] },
      { rel: 'Square.lfclass', name: 'Square', parent: 'Shape', methods: [{ name: 'Area', path: 'square.area.lfp', dynamic: true }] },
    ]);
  });

  it('Build Packed Library writes a .lfpack-lib of project programs, and Add Packed Library lists it', async () => {
    const { dir, svc, project } = setup();
    const double = new ProgramBuilder('Double').control('x', { k: 'f64' }, 1).indicator('y').node('m', 'num.mul').const('two', { k: 'f64' }, 2)
      .wire('x.value', 'm.a').wire('two.value', 'm.b').wire('m.value', 'y.value').connector(['x'], ['y']).doc;
    fs.writeFileSync(path.join(dir, 'double.lfp'), serializeProgram(double));
    const out = await svc.buildLibrary({ name: 'Bench Math', libraryVersion: '1.0.0', programs: ['double.lfp'], includeSource: false }, path.join(dir, 'libs', 'bench'));
    expect(out).toBe(path.join(dir, 'libs', 'bench.lfpack-lib'));
    expect(readPackedLibManifest(new Uint8Array(fs.readFileSync(out)))).toMatchObject({ name: 'Bench Math', libraryVersion: '1.0.0', exports: [{ path: 'double.lfp' }] });
    await svc.addLibrary(out);
    await svc.addLibrary(out);
    expect(project().doc.libraries).toEqual([{ path: 'libs/bench.lfpack-lib' }]);
    expect((await svc.tree()).libraries).toEqual([{ rel: 'libs/bench.lfpack-lib', name: 'Bench Math', version: '1.0.0', programs: [{ name: 'Double', path: 'double.lfp' }] }]);
    fs.rmSync(out);
    expect((await svc.tree()).libraries[0].error).toBe('The library file is missing.');
    await svc.removeLibrary('libs/bench.lfpack-lib');
    expect(project().doc.libraries).toEqual([]);
    await expect(svc.buildLibrary({ name: 'X', libraryVersion: 'one', programs: ['double.lfp'], includeSource: false }, path.join(dir, 'x'))).rejects.toThrow(/1\.0\.0/);
  });
});

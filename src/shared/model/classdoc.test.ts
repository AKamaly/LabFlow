import { describe, expect, it } from 'vitest';
import { classInfo, defaultValue, isAssignable, typeLabel, type DataType } from '../types/datatype';
import { valueMatches } from '../types/variant';
import {
  checkClass, methodPath, newClass, newMethodProgram, overridableMethods, parentPath, parseClass, registerClassDocs,
  serializeClass, type ClassDoc,
} from './classdoc';
import { parseProgram, parseProject, serializeProgram, serializeProject } from './schema';

const shape: ClassDoc = { ...newClass('Shape'), fields: [{ name: 'name', type: { k: 'string' }, private: false }],
  methods: [{ name: 'area', path: 'methods/area.lfp', dynamic: true, scope: 'public' }] };
const square: ClassDoc = { ...newClass('Square', '../base/Shape.lfclass'), fields: [{ name: 'side', type: { k: 'f64' }, private: true }],
  methods: [{ name: 'area', path: 'square-area.lfp', dynamic: true, scope: 'public' }, { name: 'grow', path: 'grow.lfp', dynamic: false, scope: 'private' }] };

describe('class files', () => {
  it('round-trips through serialize and parse', () => {
    const text = serializeClass(square);
    const r = parseClass(text);
    expect(r).toEqual({ ok: true, doc: square });
    expect(text.endsWith('\n')).toBe(true);
  });

  it('refuses a newer format, a corrupt file and repeated names', () => {
    expect(parseClass(JSON.stringify({ ...shape, version: 2 }))).toEqual({ ok: false,
      error: 'This class was saved by a newer LabFlow (format 2). Update LabFlow to open it.' });
    const bad = parseClass('{ "format": "labflow.class", ');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/line 1, column \d+/);
    const twice = checkClass({ ...shape, fields: [...shape.fields, ...shape.fields] });
    expect(twice.ok).toBe(false);
    if (!twice.ok) expect(twice.error).toContain('The field "name" is listed twice.');
    expect(checkClass({ format: 'labflow.program' })).toEqual({ ok: false, error: 'This file is not a LabFlow class.' });
  });

  it('resolves the parent and method paths against the class file', () => {
    expect(parentPath('/p/shapes/Square.lfclass', square)).toBe('/p/base/Shape.lfclass');
    expect(methodPath('/p/base/Shape.lfclass', shape.methods[0])).toBe('/p/base/methods/area.lfp');
  });

  it('lists the dynamic parent methods a child can still override', () => {
    const child = newClass('Circle', 'Shape.lfclass');
    expect(overridableMethods(child, [shape])).toEqual([{ name: 'area', from: 'Shape' }]);
    expect(overridableMethods(square, [shape])).toEqual([]);
  });

  it('a new method program has the object first on both sides and parses as a program', () => {
    const p = newMethodProgram('/p/Square.lfclass', 'Square', 'grow');
    expect(parseProgram(serializeProgram(p)).ok).toBe(true);
    const items = new Map(p.panel.items.map((i) => [i.id, i]));
    expect(items.get(p.connector.inputs[0])?.type).toEqual({ k: 'object', class: '/p/Square.lfclass' });
    expect(items.get(p.connector.outputs[0])?.type).toEqual({ k: 'object', class: '/p/Square.lfclass' });
  });
});

describe('object data type', () => {
  registerClassDocs({ '/p/base/Shape.lfclass': shape, '/p/shapes/Square.lfclass': square, '/p/x.lfp': { format: 'labflow.program' } });
  const SHAPE: DataType = { k: 'object', class: '/p/base/Shape.lfclass' };
  const SQUARE: DataType = { k: 'object', class: '/p/shapes/Square.lfclass' };

  it('a child is exact into its parent, never the other way', () => {
    expect(isAssignable(SQUARE, SHAPE)).toBe('exact');
    expect(isAssignable(SHAPE, SHAPE)).toBe('exact');
    expect(isAssignable(SHAPE, SQUARE)).toBe(false);
    expect(isAssignable(SQUARE, { k: 'record', fields: [] })).toBe(false);
    expect(isAssignable({ k: 'array', of: SQUARE }, { k: 'array', of: SHAPE })).toBe('exact');
  });

  it('the default object carries every field up the chain', () => {
    expect(classInfo('/p/shapes/Square.lfclass')?.parent).toBe('/p/base/Shape.lfclass');
    expect(defaultValue(SQUARE)).toEqual({ class: '/p/shapes/Square.lfclass', fields: { name: '', side: 0 } });
    expect(typeLabel(SQUARE)).toBe('Square object');
    expect(valueMatches(defaultValue(SQUARE), SHAPE)).toBe(true);
    expect(valueMatches(defaultValue(SHAPE), SQUARE)).toBe(false);
  });

  it('object types and project libraries survive the program and project files', () => {
    const p = newMethodProgram('/p/base/Shape.lfclass', 'Shape', 'area');
    const back = parseProgram(serializeProgram(p));
    expect(back.ok && back.doc.panel.items[0].type).toEqual(SHAPE);
    const proj = { format: 'labflow.project' as const, version: 1 as const, name: 'P', programs: ['a.lfp', 'Shape.lfclass'], instruments: [],
      libraries: [{ path: 'libs/math.lfpack-lib', version: '1.2.0' }, { path: 'libs/io.lfpack-lib' }] };
    expect(parseProject(serializeProject(proj))).toEqual({ ok: true, doc: proj });
    expect(parseProject(JSON.stringify({ ...proj, libraries: [{ path: 'x.lfpack-lib', version: 'one' }] })).ok).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { compile } from '../../engine/compile';
import { fakeRegistry, ProgramBuilder, F64, STR } from '../../engine/test-fixtures';
import { registerRecords } from '../../engine/nodes/records';
import { DocStore } from '../store/doc-store';
import type { DataType } from '../types/datatype';
import type { ProgramDoc } from './types';
import {
  conformValue, newTypeDef, parseTypeDef, propagateTypedef, resolveDocTypes, resolveTypeRefs, serializeTypeDef,
  typedefPanelItem, typedefPathsOf, type TypeDefDoc,
} from './typedef';

const rec = (...fields: [string, DataType][]): DataType => ({ k: 'record', fields: fields.map(([name, type]) => ({ name, type })) });
const SETTINGS = '/p/types/Settings.lftype';
const ref = (path = 'types/Settings.lftype'): DataType => ({ k: 'ref', path });

const v1 = newTypeDef('Settings', rec(['gain', F64], ['offset', F64]), { kind: 'record', props: {} });

function reg() {
  const r = fakeRegistry();
  registerRecords(r);
  return r;
}

/** A program with a Settings control unbundled into two indicators. */
function unbundler(name = 'Main'): ProgramBuilder {
  return new ProgramBuilder(name)
    .control('s', ref(), { gain: 2, offset: 0.5 }, { kind: 'record' })
    .node('u', 'rec.unbundle', { names: ['gain', 'offset'], fields: [{ name: 'gain', type: F64 }, { name: 'offset', type: F64 }] })
    .indicator('g', F64).indicator('o', F64)
    .wire('s.value', 'u.rec', 'w-in').wire('u.gain', 'g.value', 'w-gain').wire('u.offset', 'o.value', 'w-offset');
}

describe('typedef files (.lftype)', () => {
  it('round-trips and refuses newer or foreign files', () => {
    const text = serializeTypeDef(v1);
    const back = parseTypeDef(text);
    expect(back).toEqual({ ok: true, doc: v1 });
    expect(JSON.parse(text).format).toBe('labflow.type');
    expect(parseTypeDef(text.replace('"version": 1', '"version": 2'))).toEqual({ ok: false,
      error: 'This type definition was saved by a newer LabFlow (format 2). Update LabFlow to open it.' });
    expect(parseTypeDef('{"format":"labflow.program"}')).toEqual({ ok: false, error: 'This file is not a LabFlow type definition.' });
    const bad = parseTypeDef('{"format": "labflow.type",');
    expect(bad.ok).toBe(false);
  });

  it('places a panel item from a typedef', () => {
    const item = typedefPanelItem(v1, 'types/Settings.lftype', 'control', { x: 13, y: 21 }, 'i9');
    expect(item).toMatchObject({ id: 'i9', kind: 'record', role: 'control', label: 'Settings', type: ref(), value: { gain: 0, offset: 0 }, x: 16, y: 24 });
  });
});

describe('resolving typedef references', () => {
  const types: Record<string, TypeDefDoc> = {
    [SETTINGS]: v1,
    '/p/types/Outer.lftype': newTypeDef('Outer', rec(['inner', ref('Settings.lftype')], ['n', F64]), { kind: 'record', props: {} }),
    '/p/types/A.lftype': newTypeDef('A', rec(['b', ref('B.lftype')]), { kind: 'record', props: {} }),
    '/p/types/B.lftype': newTypeDef('B', rec(['a', ref('A.lftype')]), { kind: 'record', props: {} }),
  };
  const get = (p: string) => types[p];

  it('resolves nested references relative to each file', () => {
    expect(resolveTypeRefs({ k: 'array', of: ref('types/Outer.lftype') }, '/p', get)).toEqual({ type: { k: 'array', of:
      rec(['inner', rec(['gain', F64], ['offset', F64])], ['n', F64]) } });
  });

  it('reports a missing file and a cycle', () => {
    expect(resolveTypeRefs(ref('types/Nope.lftype'), '/p', get)).toEqual({ error: 'The type definition /p/types/Nope.lftype could not be read.' });
    expect(resolveTypeRefs(ref('types/A.lftype'), '/p', get)).toEqual({ error: 'The type A refers to itself through B.' });
  });

  it('resolves panel items and node configs, and lists the files used', () => {
    const doc = unbundler().const('k', ref(), { gain: 1, offset: 1 }).doc;
    expect(typedefPathsOf(doc, '/p')).toEqual([SETTINGS]);
    const r = resolveDocTypes(doc, '/p', get);
    expect(r.errors).toEqual([]);
    expect(r.doc.panel.items[0].type).toEqual(v1.type);
    expect(r.doc.diagram.nodes.find((n) => n.id === 'k')!.config['type']).toEqual(v1.type);
    expect(doc.panel.items[0].type).toEqual(ref());   // input untouched
    const plain = new ProgramBuilder().control('x', F64).doc;
    expect(resolveDocTypes(plain, '/p', get).doc).toBe(plain);   // no references, no copy
  });

  it('the compiler resolves references, and a missing one is a compile error', () => {
    const doc = unbundler().doc;
    const ok = compile('/p/main.lfp', () => doc, reg(), { getType: get });
    expect(ok.ok).toBe(true);
    // A record built to the typedef's layout fits an indicator of the typedef type only once the reference is resolved.
    const built = new ProgramBuilder().const('g', F64, 1).const('o', F64, 2)
      .node('b', 'rec.bundle', { fields: [{ name: 'gain', type: F64 }, { name: 'offset', type: F64 }] }).indicator('out', ref())
      .wire('g.value', 'b.gain').wire('o.value', 'b.offset').wire('b.rec', 'out.value').doc;
    expect(compile('/p/main.lfp', () => built, reg(), { getType: get }).ok).toBe(true);
    const missing = compile('/p/main.lfp', () => doc, reg());
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors[0]).toMatchObject({ code: 'missing-typedef', program: '/p/main.lfp',
        message: 'Panel item "s" uses the type Settings: the type definition /p/types/Settings.lftype could not be read.' });
    }
  });
});

describe('conforming values to a changed type', () => {
  it('keeps matching fields, fills new ones with defaults and drops removed ones', () => {
    expect(conformValue({ gain: 2, offset: 1 }, rec(['gain', F64], ['offset', F64]), rec(['gain', F64], ['label', STR])))
      .toEqual({ gain: 2, label: '' });
    expect(conformValue({ gain: 2 }, rec(['gain', F64], ['offset', F64]), rec(['gain', F64], ['offset', F64], ['on', { k: 'bool' }])))
      .toEqual({ gain: 2, offset: 0, on: false });
  });
  it('maps choices by name and widens numbers', () => {
    expect(conformValue(1, { k: 'enum', items: ['low', 'high'] }, { k: 'enum', items: ['off', 'low', 'high'] })).toBe(2);
    expect(conformValue(3, { k: 'i32' }, { k: 'f64' })).toBe(3);
    expect(conformValue('x', { k: 'string' }, { k: 'f64' })).toBe(0);
    expect(conformValue([{ a: 1 }], { k: 'array', of: rec(['a', F64]) }, { k: 'array', of: rec(['a', F64], ['b', F64]) }))
      .toEqual([{ a: 1, b: 0 }]);
  });
});

describe('editing a typedef updates every program that uses it', () => {
  const v2 = newTypeDef('Settings', rec(['gain', F64], ['offset', F64], ['label', STR]), { kind: 'record', props: {} });

  it('adding a field to a record typedef updates three programs', () => {
    const store = new DocStore();
    const a = store.open(unbundler('A').doc, '/p/a.lfp');
    const b = store.open(new ProgramBuilder('B').const('k', ref(), { gain: 1, offset: 2 }).doc, '/p/b.lfp');
    const c = store.open(new ProgramBuilder('C').control('list', { k: 'array', of: ref('../types/Settings.lftype') }, [{ gain: 1, offset: 0 }],
      { kind: 'array' }).doc, '/p/sub/c.lfp');
    const other = store.open(new ProgramBuilder('Other').control('x', F64).doc, '/p/other.lfp');
    const applies: string[] = [];
    store.on((e) => {
      if (e.t === 'patches') applies.push(e.docId);
    });

    const r = propagateTypedef(store, { path: SETTINGS, before: v1, after: v2 });

    expect(r.updated.sort()).toEqual([a, b, c].sort());
    expect(r.skipped).toEqual([]);
    expect(applies.sort()).toEqual([a, b, c].sort());   // one apply per program, none for the program that does not use it
    expect(store.get(a).panel.items.find((i) => i.id === 's')!.value).toEqual({ gain: 2, offset: 0.5, label: '' });
    expect(store.get(b).diagram.nodes.find((n) => n.id === 'k')!.config['value']).toEqual({ gain: 1, offset: 2, label: '' });
    expect(store.get(c).panel.items[0].value).toEqual([{ gain: 1, offset: 0, label: '' }]);
    expect(store.get(a).diagram.nodes.find((n) => n.id === 'u')!.config['fields'])
      .toEqual([{ name: 'gain', type: F64 }, { name: 'offset', type: F64 }, { name: 'label', type: STR }]);
    expect(store.get(other)).toBe(store.get(other));
    expect(store.isDirty(other)).toBe(false);
    expect(store.undo(b)).toBe(true);
    expect(store.get(b).diagram.nodes.find((n) => n.id === 'k')!.config['value']).toEqual({ gain: 1, offset: 2 });
  });

  it('removing a field breaks only the wires that used it', () => {
    const smaller = newTypeDef('Settings', rec(['gain', F64]), { kind: 'record', props: {} });
    const store = new DocStore();
    const id = store.open(unbundler().doc, '/p/main.lfp');
    propagateTypedef(store, { path: SETTINGS, before: v1, after: smaller });
    const doc: ProgramDoc = store.get(id);
    expect(doc.diagram.wires.map((w) => w.id).sort()).toEqual(['w-gain', 'w-in', 'w-offset']);   // the wire stays, shown broken
    expect(doc.panel.items[0].value).toEqual({ gain: 2 });
    const r = compile('/p/main.lfp', () => doc, reg(), { getType: (p) => (p === SETTINGS ? smaller : undefined) });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.map((e) => e.wireId)).toEqual(['w-offset']);
      expect(r.errors[0].message).toBe('Unbundle has no output "offset".');
    }
  });

  it('a bundle feeding a typedef indicator loses the removed input; a running program is skipped', () => {
    const smaller = newTypeDef('Settings', rec(['gain', F64]), { kind: 'record', props: {} });
    const doc = new ProgramBuilder().const('g', F64, 1).const('o', F64, 2)
      .node('b', 'rec.bundle', { fields: [{ name: 'gain', type: F64 }, { name: 'offset', type: F64 }] })
      .indicator('out', ref())
      .wire('g.value', 'b.gain', 'w-g').wire('o.value', 'b.offset', 'w-o').wire('b.rec', 'out.value', 'w-out').doc;
    const store = new DocStore();
    const id = store.open(doc, '/p/main.lfp');
    const locked = store.open(unbundler('Busy').doc, '/p/busy.lfp');
    store.setLocked(locked, true);
    const r = propagateTypedef(store, { path: SETTINGS, before: v1, after: smaller });
    expect(r.updated).toEqual([id]);
    expect(r.skipped).toEqual([{ docId: locked, reason: 'Stop the run to edit this program.' }]);
    const out = compile('/p/main.lfp', () => store.get(id), reg(), { getType: () => smaller });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors.map((e) => e.wireId)).toEqual(['w-o']);
  });

  it('a control follows a change of the typedef control kind', () => {
    const before = newTypeDef('Mode', { k: 'enum', items: ['a', 'b'] }, { kind: 'enum', props: {} });
    const after = newTypeDef('Mode', { k: 'enum', items: ['z', 'b'] }, { kind: 'slider', props: { min: 0, max: 1 } });
    const store = new DocStore();
    const id = store.open(new ProgramBuilder().control('m', { k: 'ref', path: '/t/Mode.lftype' }, 1, { kind: 'enum', props: { note: 'x' } }).doc, null);
    propagateTypedef(store, { path: '/t/Mode.lftype', before, after });
    expect(store.get(id).panel.items[0]).toMatchObject({ kind: 'slider', value: 1, props: { note: 'x', min: 0, max: 1 } });
  });
});

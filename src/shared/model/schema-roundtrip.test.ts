// C1, C2 and Minor 5 of the engine review: every DataType kind, and every value shape a document can hold,
// survives save then open. The sample table is typed so a new DataType kind fails to compile until it is added.
import { describe, expect, it } from 'vitest';
import type { DataType } from '../types/datatype';
import { defaultValue } from '../types/datatype';
import type { DiagramNode, PanelItem, ProgramDoc, ProjectDoc } from './types';
import { newProgram, parseProgram, parseProject, serializeProgram, serializeProject } from './schema';

type Samples = { [K in DataType['k']]: { type: Extract<DataType, { k: K }>; value: unknown } };

const IMAGE = { w: 2, h: 1, channels: 1 as const, data: new Uint8Array([0, 255]) };
const SAMPLES: Samples = {
  f64: { type: { k: 'f64' }, value: 1.5 },
  i32: { type: { k: 'i32' }, value: -7 },
  u32: { type: { k: 'u32' }, value: 4000000000 },
  u8: { type: { k: 'u8' }, value: 200 },
  i16: { type: { k: 'i16' }, value: -300 },
  u16: { type: { k: 'u16' }, value: 60000 },
  i64: { type: { k: 'i64' }, value: 2n ** 62n + 5n },
  c128: { type: { k: 'c128' }, value: { re: 1, im: -2 } },
  i8: { type: { k: 'i8' }, value: -100 },
  u64: { type: { k: 'u64' }, value: 2n ** 64n - 1n },
  f32: { type: { k: 'f32' }, value: Math.fround(0.1) },
  ext: { type: { k: 'ext' }, value: 1 / 3 },
  c64: { type: { k: 'c64' }, value: { re: 0.5, im: -0.25 } },
  bool: { type: { k: 'bool' }, value: true },
  string: { type: { k: 'string' }, value: 'hi' },
  path: { type: { k: 'path' }, value: '/tmp/x.csv' },
  time: { type: { k: 'time' }, value: 1700000000000 },
  array: { type: { k: 'array', of: { k: 'array', of: { k: 'i64' } } }, value: [[1n, -2n], []] },
  record: {
    type: { k: 'record', fields: [{ name: 'n', type: { k: 'i64' } }, { name: 'img', type: { k: 'image' } },
      { name: 'r', type: { k: 'ref', path: 'Point.lftype' } }] },
    value: { n: -9n, img: IMAGE, r: { x: 1 } },
  },
  enum: { type: { k: 'enum', items: ['A', 'B'] }, value: 1 },
  waveform: { type: { k: 'waveform' }, value: { t0: 5, dt: 0.1, y: [1, 2] } },
  error: { type: { k: 'error' }, value: { status: true, code: 5, source: 'x' } },
  session: { type: { k: 'session' }, value: 'SIM::DMM' },
  image: { type: { k: 'image' }, value: IMAGE },
  void: { type: { k: 'void' }, value: undefined },
  variant: { type: { k: 'variant' }, value: { type: { k: 'i64' }, value: 3n, attrs: { big: 4n } } },
  job: { type: { k: 'job' }, value: '' },
  queue: { type: { k: 'queue', of: { k: 'record', fields: [{ name: 'a', type: { k: 'f64' } }] } }, value: '' },
  notifier: { type: { k: 'notifier', of: { k: 'string' } }, value: '' },
  semaphore: { type: { k: 'semaphore' }, value: '' },
  userEvent: { type: { k: 'userEvent', of: { k: 'ref', path: 'types/Ev.lftype' } }, value: '' },
  ref: { type: { k: 'ref', path: 'Point.lftype' }, value: { x: 1, y: 2 } },
  object: { type: { k: 'object', class: '/lib/Shape.lfclass' }, value: { class: '/lib/Shape.lfclass', fields: { n: 1n } } },
};

function docWithEverything(useDefaults: boolean): ProgramDoc {
  const doc = newProgram('All kinds');
  const nodes: DiagramNode[] = [];
  Object.values(SAMPLES).forEach((s, i) => {
    const value = useDefaults ? defaultValue(s.type) : s.value;
    const item: PanelItem = { id: `p${i}`, kind: 'numeric', role: 'control', label: s.type.k, showLabel: true,
      x: 0, y: i * 30, w: 80, h: 24, type: s.type, value, props: { def: value } };
    doc.panel.items.push(item);
    nodes.push({ id: `c${i}`, kind: 'const', x: 100, y: i * 30, config: { type: s.type, value } });
    // A typed value inside a typed list, as a shift register initial value or a list constant holds.
    nodes.push({ id: `l${i}`, kind: 'const', x: 200, y: i * 30,
      config: { type: { k: 'array', of: s.type }, value: [value, value] } });
  });
  doc.diagram.nodes.push(...nodes);
  // Nested: the same constants inside a loop frame, with a frame config holding an i64.
  doc.diagram.nodes.push({ id: 'L', kind: 'loop.for', x: 0, y: 0, config: { tunnels: [], shifts: [{ id: 's', init: 5n }] },
    frames: [{ id: 'f0', config: { limit: 9n }, diagram: { nodes: nodes.map((n) => ({ ...n, id: `in-${n.id}` })), wires: [], notes: [] } }] });
  return doc;
}

describe('documents keep every DataType kind and every value (C1, C2, image values)', () => {
  for (const useDefaults of [false, true]) {
    it(`save then open gives an equal document (${useDefaults ? 'type defaults' : 'sample values'})`, () => {
      const doc = docWithEverything(useDefaults);
      const text = serializeProgram(doc);
      const r = parseProgram(text);
      if (!r.ok) throw new Error(r.error);
      expect(r.doc).toEqual(doc);
      expect(serializeProgram(r.doc)).toBe(text);
    });
  }

  it('each kind round-trips on its own as a panel item type', () => {
    for (const s of Object.values(SAMPLES)) {
      const doc = newProgram('one');
      doc.panel.items.push({ id: 'p', kind: 'numeric', role: 'control', label: 'x', showLabel: true,
        x: 0, y: 0, w: 1, h: 1, type: s.type, value: s.value, props: {} });
      const r = parseProgram(serializeProgram(doc));
      expect(r.ok ? r.doc.panel.items[0] : r.error, s.type.k).toEqual(doc.panel.items[0]);
    }
  });

  it('restores i64 as a bigint and image data as bytes', () => {
    const r = parseProgram(serializeProgram(docWithEverything(false)));
    if (!r.ok) throw new Error(r.error);
    const byLabel = (k: string) => r.doc.panel.items.find((p) => p.label === k)!;
    expect(byLabel('i64').value).toBe(2n ** 62n + 5n);
    expect((byLabel('image').value as { data: unknown }).data).toBeInstanceOf(Uint8Array);
    const c = r.doc.diagram.nodes.find((n) => n.id === 'c6')!;
    expect(typeof c.config.value).toBe('bigint');
  });

  it('stores i64 as a decimal string (JSON-safe, no precision loss)', () => {
    const doc = newProgram('i64');
    doc.diagram.nodes.push({ id: 'c', kind: 'const', x: 0, y: 0, config: { type: { k: 'i64' }, value: 9007199254740993n } });
    const text = serializeProgram(doc);
    expect(text).toContain('"9007199254740993"');
  });

  it('opens an older file that holds an i64 as a plain number and gives a bigint', () => {
    const doc = newProgram('old');
    const text = serializeProgram(doc).replace('"items": []',
      '"items": [{"id":"p","kind":"numeric","role":"control","label":"n","showLabel":true,"x":0,"y":0,"w":1,"h":1,'
      + '"type":{"k":"record","fields":[{"name":"n","type":{"k":"i64"}}]},"value":{"n":42},"props":{}}]')
      .replace('"nodes": []', '"nodes": [{"id":"c","kind":"const","x":0,"y":0,"config":{"type":{"k":"i64"},"value":7}}]');
    const r = parseProgram(text);
    if (!r.ok) throw new Error(r.error);
    expect(r.doc.panel.items[0].value).toEqual({ n: 42n });
    expect(r.doc.diagram.nodes[0].config.value).toBe(7n);
  });
});

describe('project files keep every field', () => {
  // Required<ProjectDoc>: a new optional ProjectDoc field fails to compile here until the test covers it.
  const full: Required<ProjectDoc> = {
    format: 'labflow.project', version: 1, name: 'P', programs: ['main.lfp', 'sub/a.lfp'],
    instruments: [{ alias: 'dmm', resource: 'SIM::DMM' }],
    databases: [{ alias: 'db', connection: 'sqlite:///tmp/x.db' }],
    libraries: [{ path: 'lib/a.lfpkg', version: '1.2.0' }, { path: 'lib/b' }],
    globals: ['shared.lfglobals'],
    strings: { en: { title: 'Bench' }, ar: { title: 'Bench (ar)' } },
    builds: [{ name: 'App', main: 'main.lfp', title: 'App', packs: ['p'], version: '1.0.0', icon: 'i.png' },
      { name: 'NoIcon', main: 'main.lfp', title: 'B', packs: [], version: '2' }],
  };

  it('save then open gives an equal project, with every field present', () => {
    const text = serializeProject(full);
    const r = parseProject(text);
    if (!r.ok) throw new Error(r.error);
    expect(r.doc).toEqual(full);
    expect(Object.keys(r.doc).sort()).toEqual(Object.keys(full).sort());
    expect(serializeProject(r.doc)).toBe(text);
  });

  it('serializeProject writes builds (saving a project kept dropping its build settings)', () => {
    const r = parseProject(serializeProject({ ...full, builds: full.builds }));
    expect(r.ok && r.doc.builds).toEqual(full.builds);
  });
});

describe('type definition files keep nested element types and i64 values', () => {
  it('a typedef of a queue of i64 with an i64 prop round-trips', async () => {
    const { newTypeDef, parseTypeDef, serializeTypeDef } = await import('./typedef');
    const td = newTypeDef('Q', { k: 'record', fields: [{ name: 'q', type: { k: 'queue', of: { k: 'i64' } } },
      { name: 'r', type: { k: 'ref', path: 'P.lftype' } }] }, { kind: 'record', props: { max: 5n } });
    const r = parseTypeDef(serializeTypeDef(td));
    expect(r.ok && r.doc).toEqual(td);
  });
});

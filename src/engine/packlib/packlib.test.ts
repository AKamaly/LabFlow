// Packed libraries: build a .lfpack-lib from programs, then reference and call it from another program.
import { describe, expect, it } from 'vitest';
import { MANIFEST_NAME, PACKLIB_FORMAT, splitLibraryPath } from '../../shared/model/packlib';
import type { DiagramNode, Frame, PanelItem, ProgramDoc, Wire } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { compile } from '../compile';
import { registerAll } from '../nodes/index';
import { NodeRegistry } from '../registry';
import { run } from '../scheduler';
import { memIO } from '../test-fixtures';
import { LABFLOW_VERSION } from '../nodes/reports';
import { buildPackedLib, decodeValue, encodeValue, PackLibError, packedLibResolver, readPackedLib, readZip, writeZip } from './index';

const reg = new NodeRegistry();
registerAll(reg);

const F64: DataType = { k: 'f64' };
const I32: DataType = { k: 'i32' };
const STR: DataType = { k: 'string' };

const item = (id: string, role: 'control' | 'indicator', type: DataType, value: unknown): PanelItem =>
  ({ id, kind: 'numeric', role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props: {} });
const node = (id: string, kind: string, config: Record<string, unknown> = {}, frames?: Frame[]): DiagramNode =>
  (frames ? { id, kind, x: 0, y: 0, config, frames } : { id, kind, x: 0, y: 0, config });
const term = (id: string): DiagramNode => node(id, 'terminal', { item: id });
const konst = (id: string, type: DataType, value: unknown): DiagramNode => node(id, 'const', { type, value });
let seq = 0;
const wire = (from: string, to: string): Wire => {
  const s = (x: string) => ({ node: x.slice(0, x.indexOf('.')), port: x.slice(x.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: s(from), to: s(to) };
};
const prog = (name: string, items: PanelItem[], nodes: DiagramNode[], wires: Wire[], inputs: string[] = [], outputs: string[] = []): ProgramDoc => ({
  format: 'labflow.program', version: 1, id: name, name, description: `${name} does things.`, panel: { width: 400, height: 300, items },
  diagram: { nodes, wires, notes: [] }, connector: { inputs, outputs }, icon: { text: name, glyph: 'none' },
});

/** /src/lib: scale (x * gain + offset, through a private helper) and grade (a Case on an integer, a For loop sum). */
function sources(): Record<string, ProgramDoc> {
  return {
    '/src/lib/helpers/mul.lfp': prog('mul', [item('a', 'control', F64, 0), item('b', 'control', F64, 1), item('p', 'indicator', F64, 0)],
      [term('a'), term('b'), node('m', 'num.mul'), term('p')], [wire('a.value', 'm.a'), wire('b.value', 'm.b'), wire('m.value', 'p.value')], ['a', 'b'], ['p']),
    '/src/lib/scale.lfp': prog('Scale', [item('x', 'control', F64, 0), item('gain', 'control', F64, 2), item('y', 'indicator', F64, 0)],
      [term('x'), term('gain'), node('mul', 'sub', { path: 'helpers/mul.lfp' }), konst('off', F64, 0.5), node('add', 'num.add'), term('y')],
      [wire('x.value', 'mul.in:a'), wire('gain.value', 'mul.in:b'), wire('mul.out:p', 'add.a'), wire('off.value', 'add.b'), wire('add.value', 'y.value')],
      ['x', 'gain'], ['y']),
    '/src/lib/grade.lfp': prog('Grade', [item('n', 'control', I32, 0), item('label', 'indicator', STR, ''), item('sum', 'indicator', F64, 0)], [
      term('n'),
      node('case', 'case', { tunnels: [{ id: 't', dir: 'out' }] }, [
        { id: 'f0', match: ['..0'], diagram: { nodes: [konst('c', STR, 'none')], wires: [wire('c.value', '@out.tun:t')], notes: [] } },
        { id: 'f1', match: ['1..3'], diagram: { nodes: [konst('c', STR, 'few')], wires: [wire('c.value', '@out.tun:t')], notes: [] } },
        { id: 'f2', isDefault: true, diagram: { nodes: [konst('c', STR, 'many')], wires: [wire('c.value', '@out.tun:t')], notes: [] } },
      ]),
      konst('zero', F64, 0),
      node('loop', 'loop.for', { shifts: [{ id: 's', type: F64 }] }, [{ id: 'f0', diagram: { nodes: [node('add', 'num.add')],
        wires: [wire('@in.sr:s', 'add.a'), wire('@in.i', 'add.b'), wire('add.value', '@out.sr:s')], notes: [] } }]),
      term('label'), term('sum'),
    ], [wire('n.value', 'case.select'), wire('case.tun:t', 'label.value'), wire('n.value', 'loop.count'), wire('zero.value', 'loop.sr:s'),
      wire('loop.sr:s', 'sum.value')], ['n'], ['label', 'sum']),
  };
}

function pack(over: Partial<Parameters<typeof buildPackedLib>[0]> = {}): Uint8Array {
  const docs = sources();
  return buildPackedLib({ name: 'Bench Math', libraryVersion: '1.2.0', root: '/src/lib', programs: ['/src/lib/scale.lfp', '/src/lib/grade.lfp'], ...over },
    (p) => docs[p], reg);
}

/** A caller at /proj/main.lfp that calls programs of /proj/libs/math.lfpack-lib. */
async function callLibrary(bytes: Uint8Array, main: ProgramDoc, controls: Record<string, unknown> = {}, opts: { want?: string } = {}) {
  const files: Record<string, Uint8Array> = { '/proj/libs/math.lfpack-lib': bytes };
  const resolver = packedLibResolver((p) => files[p], reg, { wantVersion: () => opts.want });
  const c = compile('/proj/main.lfp', (p) => (p === '/proj/main.lfp' ? main : undefined), reg, { prebuilt: resolver });
  if (!c.ok) return { errors: c.errors.map((e) => e.message) };
  const io = memIO(controls);
  const result = await run(c.graph, io, `pl-${++seq}`).done;
  return { result, io };
}

const scaleCaller = (): ProgramDoc => prog('main', [item('x', 'control', F64, 4), item('y', 'indicator', F64, 0)],
  [term('x'), node('s', 'sub', { path: 'libs/math.lfpack-lib/scale.lfp' }), konst('g', F64, 10), term('y')],
  [wire('x.value', 's.in:x'), wire('g.value', 's.in:gain'), wire('s.out:y', 'y.value')]);

describe('packed libraries', () => {
  it('build, reference and call one', async () => {
    const r = await callLibrary(pack(), scaleCaller(), { x: 4 });
    expect(r.errors).toBeUndefined();
    expect(r.result?.status).toBe('ok');
    expect(r.io?.indicator('y')).toBe(40.5);
  });

  it('a newer minimum version is refused with a plain message', async () => {
    const r = await callLibrary(pack({ minLabFlow: '9.0.0' }), scaleCaller());
    expect(r.errors?.[0]).toContain(`Bench Math needs LabFlow 9.0.0 or newer. This is LabFlow ${LABFLOW_VERSION}. Update LabFlow to use it.`);
  });

  it('structures inside the library run the same after packing', async () => {
    const main = prog('main', [item('n', 'control', I32, 0), item('label', 'indicator', STR, ''), item('sum', 'indicator', F64, 0)],
      [term('n'), node('g', 'sub', { path: 'libs/math.lfpack-lib/grade.lfp' }), term('label'), term('sum')],
      [wire('n.value', 'g.in:n'), wire('g.out:label', 'label.value'), wire('g.out:sum', 'sum.value')]);
    const bytes = pack();
    const seen: unknown[] = [];
    for (const n of [-2, 0, 2, 3, 5]) {
      const r = await callLibrary(bytes, main, { n });
      seen.push([r.io?.indicator('label'), r.io?.indicator('sum')]);
    }
    expect(seen).toEqual([['none', 0], ['none', 0], ['few', 1], ['few', 3], ['many', 10]]);
  });

  it('keeps diagrams out unless includeSource, and lists exports with their connectors', () => {
    const files = readZip(pack());
    const manifest = JSON.parse(new TextDecoder().decode(files.get(MANIFEST_NAME)!));
    expect(manifest.format).toBe(PACKLIB_FORMAT);
    expect(manifest.exports.map((e: { path: string }) => e.path)).toEqual(['scale.lfp', 'grade.lfp']);
    expect(manifest.exports[0].connector.inputs).toEqual([{ id: 'x', label: 'x', type: F64 }, { id: 'gain', label: 'gain', type: F64 }]);
    expect(manifest.programs).toEqual(expect.arrayContaining(['scale.lfp', 'grade.lfp', 'helpers/mul.lfp']));
    expect([...files.keys()].some((k) => k.startsWith('source/'))).toBe(false);
    const compiled = new TextDecoder().decode(files.get('programs/scale.lfp.json')!);
    expect(compiled).not.toContain('"from":{');   // no diagram wires
    const lib = readPackedLib(pack(), '/x/m.lfpack-lib', reg);
    expect(lib.programs.get('/x/m.lfpack-lib/scale.lfp')!.doc.diagram.nodes).toEqual([]);

    const withSource = readZip(pack({ includeSource: true }));
    expect(new TextDecoder().decode(withSource.get('source/scale.lfp')!)).toContain('"labflow.program"');
  });

  it('only exported programs can be called', async () => {
    const main = prog('main', [], [node('s', 'sub', { path: 'libs/math.lfpack-lib/helpers/mul.lfp' })], []);
    const r = await callLibrary(pack(), main);
    expect(r.errors?.[0]).toContain('helpers/mul.lfp is not one of the programs Bench Math shares');
  });

  it('checks the library version the project asks for', async () => {
    const r = await callLibrary(pack(), scaleCaller(), {}, { want: '2.0.0' });
    expect(r.errors?.[0]).toContain('The project needs Bench Math 2.0.0 or newer, but this file is version 1.2.0.');
    expect((await callLibrary(pack(), scaleCaller(), {}, { want: '1.1.0' })).errors).toBeUndefined();
  });

  it('refuses a library with compile errors, class code, a bad version or a damaged file', () => {
    const docs = sources();
    docs['/src/lib/scale.lfp'].diagram.wires.pop();   // y unwired is fine; break the adder instead
    docs['/src/lib/scale.lfp'].diagram.wires = docs['/src/lib/scale.lfp'].diagram.wires.filter((w) => w.to.port !== 'b');
    expect(() => buildPackedLib({ name: 'L', libraryVersion: '1.0.0', root: '/src/lib', programs: ['/src/lib/scale.lfp'] }, (p) => docs[p], reg))
      .toThrow(/scale.lfp: Add: input b needs a wire/);
    expect(() => pack({ libraryVersion: 'v1' })).toThrow(PackLibError);
    const cls = prog('C', [], [node('n', 'obj.new', { class: 'X.lfclass' })], []);
    expect(() => buildPackedLib({ name: 'L', libraryVersion: '1.0.0', root: '/src', programs: ['/src/c.lfp'] },
      (p) => (p === '/src/c.lfp' ? cls : (p === '/src/X.lfclass' ? { format: 'labflow.class', version: 1, name: 'X', parent: null, fields: [], methods: [] } as never : undefined)), reg))
      .toThrow('Packed libraries cannot hold class nodes yet (New Object in c.lfp).');
    expect(() => readPackedLib(new Uint8Array([1, 2, 3]), '/x.lfpack-lib', reg)).toThrow('This file is not a LabFlow packed library');
  });

  it('refuses a library that needs a node this LabFlow does not have', () => {
    const small = new NodeRegistry();
    expect(() => readPackedLib(pack(), '/x/m.lfpack-lib', small)).toThrow('Bench Math needs nodes num.add, num.mul, which this LabFlow does not have.');
  });
});

describe('packed library parts', () => {
  it('zip round trip, stored and deflated', () => {
    const big = new TextEncoder().encode('abc'.repeat(1000));
    const z = writeZip([{ name: 'a.txt', data: new Uint8Array([1, 2, 3]) }, { name: 'dir/b.txt', data: big }]);
    const back = readZip(z);
    expect([...back.get('a.txt')!]).toEqual([1, 2, 3]);
    expect(back.get('dir/b.txt')).toEqual(big);
    expect(z.length).toBeLessThan(big.length);
  });

  it('values that JSON cannot hold survive the codec', () => {
    const v = { big: 12345678901234567890n, img: new Uint8Array([0, 255]), counts: new Int32Array([3, -1]), m: new Map([['k', 1]]),
      s: new Set(['a']), lo: -Infinity, hi: Infinity, nan: NaN, list: [undefined, 1], neg: -0 };
    const back = decodeValue(JSON.parse(JSON.stringify(encodeValue(v)))) as typeof v;
    expect(back.big).toBe(12345678901234567890n);
    expect(back.img).toEqual(new Uint8Array([0, 255]));
    expect(back.counts).toEqual(new Int32Array([3, -1]));
    expect(back.m.get('k')).toBe(1);
    expect(back.s.has('a')).toBe(true);
    expect([back.lo, back.hi, Number.isNaN(back.nan), back.list, Object.is(back.neg, -0)]).toEqual([-Infinity, Infinity, true, [undefined, 1], true]);
    expect(() => encodeValue({ f: () => 1 })).toThrow(PackLibError);
  });

  it('splits a library path', () => {
    expect(splitLibraryPath('/a/m.lfpack-lib/f/x.lfp')).toEqual({ library: '/a/m.lfpack-lib', inner: 'f/x.lfp' });
    expect(splitLibraryPath('/a/x.lfp')).toBeNull();
    expect(splitLibraryPath('C:\\a\\m.lfpack-lib\\f\\x.lfp')).toEqual({ library: 'C:\\a\\m.lfpack-lib', inner: 'f/x.lfp' });
    expect(splitLibraryPath('/a/back\\m.lfpack-lib\\x.lfp')).toBeNull();
  });

  it('Windows paths: build from C:\\src\\lib and call it from C:\\proj, the same as on the Mac', async () => {
    const win = (p: string) => `C:${p.replace(/\//g, '\\')}`;
    const docs = Object.fromEntries(Object.entries(sources()).map(([k, v]) => [win(k), v]));
    const bytes = buildPackedLib({ name: 'Bench Math', libraryVersion: '1.2.0', root: win('/src/lib'), programs: [win('/src/lib/scale.lfp'), win('/src/lib/grade.lfp')] },
      (p) => docs[p], reg);
    const files: Record<string, Uint8Array> = { [win('/proj/libs/math.lfpack-lib')]: bytes };
    const lib = readPackedLib(bytes, win('/proj/libs/math.lfpack-lib'), reg);
    expect(lib.manifest.exports.map((e) => e.path).sort()).toEqual(['grade.lfp', 'scale.lfp']);
    const c = compile(win('/proj/main.lfp'), (p) => (p === win('/proj/main.lfp') ? scaleCaller() : undefined), reg,
      { prebuilt: packedLibResolver((p) => files[p], reg) });
    expect(c.ok ? [] : c.errors.map((e) => e.message)).toEqual([]);
    if (!c.ok) return;
    const io = memIO({ x: 4 });
    expect((await run(c.graph, io, `pl-${++seq}`).done).status).toBe('ok');
    expect(io.indicator('y')).toBe(40.5);
  });
});

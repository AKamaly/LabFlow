// Real-file decoder tests on synthetic files written by our own writer (test/fixtures/interop/make-lvvi.ts).
// Each case pins one layout fact the public set showed (docs/interop/FORMAT-NOTES.md); no public file is copied.
//
// LabVIEW is a trademark of National Instruments.
import { describe, expect, it } from 'vitest';
import { classRefDesc, clusterDesc, desc, diagramHeap, dthpSection, emptyPanelHeap, frame, i16s, leaf, list, lvFile, numDesc, ref, term,
  typedefDesc, vctpSection, wire, type HNode } from '../../test/fixtures/interop/make-lvvi';
import type { DecodedDiagram, DecodedFunction, DecodedStructure, DecodedVi } from './decoded';
import { decodeLvVi } from './lvdecode';
import { C, T } from './lvnames';
import { readRsrc } from './rsrc';
import type { ViInfo } from './vi';

const u16 = (n: number) => [(n >> 8) & 255, n & 255];

function decode(top: { nodes?: HNode[]; plane?: HNode[]; wires?: HNode[] }, types: { descs: number[][]; top: number[] },
  classType?: (names: string[]) => import('../shared/types/datatype').DataType | undefined): DecodedVi {
  const bytes = lvFile({ FPHb: emptyPanelHeap(), BDHb: diagramHeap(top), VCTP: vctpSection(types.descs, types.top),
    DTHP: dthpSection(types.top.length) });
  return decodeLvVi(readRsrc(bytes), { info: {} as ViInfo, warnings: [], classType });
}

/** A primitive with terminals: [uid, typeIndex, top, out?, wiredIn?]. */
function prim(uid: number, id: number, terms: [number, number, number, boolean, boolean][]): HNode {
  return { tag: T.object, cls: C.primitive, uid, kids: [
    list(T.termList, terms.map(([u, ty, top, out, wiredIn]) => term(u, { out, wiredIn, inner: [leaf(T.typeIndex, [ty]), leaf(T.termBounds, i16s(top, 0, top + 8, 8))] }))),
    leaf(T.primId, u16(id))] };
}

/** A panel terminal on the plane (its panel object is not on the panel; the decoder does not need it). */
const panelTerm = (uid: number, object: number): HNode => ({ tag: T.object, cls: C.panelTerminal, uid, kids: [{ tag: T.owner, uid: object }] });

const fn = (d: DecodedDiagram, primId: number) => d.nodes.find((n) => n.kind === 'function' && n.primId === primId) as DecodedFunction;

describe('real-file decoder: terminal direction', () => {
  it('an unwired input stays an input (bit 0x8000 is set only on wired sinks; outputs carry bit 0 inside)', () => {
    // A text subset: text (top 0) and offset (top 11) wired in, length (top 21) left unwired, the result out.
    const vi = decode({
      nodes: [prim(10, 1503, [[11, 2, 0, true, false], [12, 1, 21, false, false], [13, 1, 11, false, true], [14, 2, 0, false, true]])],
      plane: [panelTerm(20, 90), panelTerm(21, 91), panelTerm(22, 92)],
      wires: [wire(30, 20, 14), wire(31, 21, 13), wire(32, 11, 22)],
    }, { descs: [numDesc(0x03), desc(0x30, [0xff, 0xff, 0xff, 0xff])], top: [0, 1] });
    const f = fn(vi.diagram, 1503);
    expect(f.terms.map((t) => `${t.dir}:${t.index}:${t.type?.k}`)).toEqual(['in:0:string', 'in:1:i32', 'in:2:i32', 'out:0:string']);
    expect(vi.diagram.wires.map((w) => `${w.from.node}.${w.from.port}>${w.to.node}.${w.to.port}`))
      .toEqual(['t20.value>n10.in:0', 't21.value>n10.in:1', 'n10.out:0>t22.value']);
  });
});

describe('real-file decoder: case selector inside the frames', () => {
  it('the selector inner terminals become an input tunnel fed by the selector wire', () => {
    const selector = term(51, { wiredIn: true, innerCls: C.caseSelector, innerUid: 52,
      inner: [list(T.termList, [ref(55), ref(56), ref(51)]), leaf(T.typeIndex, [1])] });
    const inner = (u: number): HNode => ({ tag: T.object, cls: C.term, uid: u, kids: [{ tag: T.owner, uid: 52 }] });
    const caseNode: HNode = { tag: T.object, cls: C.caseStructure, uid: 50, kids: [
      list(T.termList, [selector]),
      list(T.frames, [frame(60, { plane: [inner(55)] }),
        frame(70, { plane: [inner(56)], nodes: [prim(80, 1057, [[81, 1, 0, false, true], [82, 1, 0, true, false]])], wires: [wire(83, 56, 81)] })]),
      list(T.caseEntries, [{ tag: T.object, cls: 930, kids: [leaf(T.entryFrame, [0])] },
        { tag: T.object, cls: 930, kids: [leaf(T.entryLow, [1]), leaf(T.entryHigh, [1]), leaf(T.entryFrame, [1])] }]),
    ] };
    const vi = decode({ nodes: [caseNode], plane: [panelTerm(20, 90)], wires: [wire(30, 20, 51)] }, { descs: [numDesc(0x03)], top: [0] });
    const s = vi.diagram.nodes.find((n) => n.kind === 'structure') as DecodedStructure;
    expect(s.tunnels).toEqual([{ id: 'sel52', dir: 'in', type: { k: 'i32' } }]);
    expect(vi.diagram.wires.map((w) => `${w.from.node}.${w.from.port}>${w.to.node}.${w.to.port}`))
      .toEqual(['t20.value>n50.select', 't20.value>n50.tunnel:sel52']);
    expect(s.frames.map((f) => f.selector)).toEqual([['0'], ['1']]);
    expect(s.frames[1].diagram.wires).toEqual([{ from: { node: '@frame', port: 'tunnel:sel52' }, to: { node: 'n80', port: 'in:0' } }]);
  });
});

describe('real-file decoder: refnum types', () => {
  it('reads VISA, queue and class refnums; a class reads through the resolver, else void', () => {
    const descs = [
      numDesc(0x03, 'count'),
      desc(0x70, [...u16(0x0e), 5, ...[...'Instr'].map((c) => c.charCodeAt(0)), 0], 'VISA resource name'),
      desc(0x70, [...u16(0x12), ...u16(1), ...u16(0)], 'queue out'),
      classRefDesc(['Driver.lvlib', 'Motor.lvclass'], 'Motor in'),
      classRefDesc(['Other.lvclass']),
    ];
    const plane = [0, 1, 2, 3, 4].map((k) => ({ tag: T.object, cls: C.term, uid: 100 + k, kids: [{ tag: T.owner, cls: C.constant, uid: 200 + k,
      kids: [leaf(T.typeIndex, [k + 1])] }] }));
    const seen: string[][] = [];
    const vi = decode({ plane }, { descs, top: [0, 1, 2, 3, 4] }, (names) => {
      seen.push(names);
      return names.includes('Motor.lvclass') ? { k: 'record', fields: [{ name: 'speed', type: { k: 'f64' } }] } : undefined;
    });
    const types = vi.diagram.nodes.map((n) => (n.kind === 'constant' ? n.type : undefined));
    expect(types).toEqual([{ k: 'i32' }, { k: 'session' }, { k: 'queue', of: { k: 'i32' } },
      { k: 'record', fields: [{ name: 'speed', type: { k: 'f64' } }] }, { k: 'void' }]);
    expect(seen).toContainEqual(['Driver.lvlib', 'Motor.lvclass']);
  });

  it('a labelled refnum inside a cluster keeps its label as the field name', () => {
    const descs = [desc(0x70, [...u16(0x0e), 5, ...[...'Instr'].map((c) => c.charCodeAt(0)), 0], 'VISA resource'), numDesc(0x0a, 'volts'),
      clusterDesc([0, 1], 'settings')];
    const plane = [{ tag: T.object, cls: C.term, uid: 100, kids: [{ tag: T.owner, cls: C.constant, uid: 200, kids: [leaf(T.typeIndex, [1])] }] }];
    const vi = decode({ plane }, { descs, top: [2] });
    expect(vi.diagram.nodes[0].kind === 'constant' && vi.diagram.nodes[0].type).toEqual({ k: 'record',
      fields: [{ name: 'VISA resource', type: { k: 'session' } }, { name: 'volts', type: { k: 'f64' } }] });
  });

  it('typedef descriptors still unwrap to their nested type', () => {
    const descs = [numDesc(0x0a, 'x'), typedefDesc(['Point.ctl'], clusterDesc([0], 'Point'))];
    const plane = [{ tag: T.object, cls: C.term, uid: 100, kids: [{ tag: T.owner, cls: C.constant, uid: 200, kids: [leaf(T.typeIndex, [1])] }] }];
    const vi = decode({ plane }, { descs, top: [1] });
    expect(vi.diagram.nodes[0].kind === 'constant' && vi.diagram.nodes[0].type).toEqual({ k: 'record', fields: [{ name: 'x', type: { k: 'f64' } }] });
  });

  it('a typedef whose names have an odd length still finds its nested type, whatever that type says its length is', () => {
    // Real typedefs: the nested descriptor starts right after the names (no pad) and its own length field need not
    // fit inside the typedef, so the typedef's end bounds it.
    const inner = clusterDesc([0], 'Point');
    inner[0] = 0x00; inner[1] = 0x45;
    const descs = [numDesc(0x0a, 'x'), typedefDesc(['Pt.ctl'], inner)];
    const plane = [{ tag: T.object, cls: C.term, uid: 100, kids: [{ tag: T.owner, cls: C.constant, uid: 200, kids: [leaf(T.typeIndex, [1])] }] }];
    const vi = decode({ plane }, { descs, top: [1] });
    expect(vi.diagram.nodes[0].kind === 'constant' && vi.diagram.nodes[0].type).toEqual({ k: 'record', fields: [{ name: 'x', type: { k: 'f64' } }] });
  });

  it('a record element with an empty label is named by its position', () => {
    const descs = [numDesc(0x0a, ''), numDesc(0x03, 'n'), clusterDesc([0, 1], 'P')];
    const plane = [{ tag: T.object, cls: C.term, uid: 100, kids: [{ tag: T.owner, cls: C.constant, uid: 200, kids: [leaf(T.typeIndex, [1])] }] }];
    const vi = decode({ plane }, { descs, top: [2] });
    expect(vi.diagram.nodes[0].kind === 'constant' && vi.diagram.nodes[0].type).toEqual({ k: 'record', fields: [{ name: 'field1', type: { k: 'f64' } }, { name: 'n', type: { k: 'i32' } }] });
  });
});

describe('real-file decoder: disable structures', () => {
  it('reads the frames, the tunnels and the saved active frame (field 0x20); an output tunnel uses its default', () => {
    // Tunnel terminals (class 206) list one inner terminal per frame, then the outer one, as on a case structure.
    const tunnel = (u: number, obj: number, inners: number[], out: boolean, wiredIn: boolean): HNode =>
      term(u, { wiredIn, out, innerCls: C.disableTunnel, innerUid: obj, inner: [list(T.termList, [...inners.map(ref), ref(u)]), leaf(T.typeIndex, [1])] });
    const inner = (u: number, owner: number): HNode => ({ tag: T.object, cls: C.term, uid: u, kids: [{ tag: T.owner, uid: owner }] });
    const disable: HNode = { tag: T.object, cls: C.disable, uid: 50, kids: [
      list(T.termList, [tunnel(51, 52, [53, 54], false, true), tunnel(61, 62, [63, 64], true, false)]),
      list(T.frames, [frame(70, { plane: [inner(53, 52), inner(63, 62)] }),
        frame(80, { plane: [inner(54, 52), inner(64, 62)], nodes: [prim(90, 1057, [[91, 1, 0, false, true], [92, 1, 0, true, false]])],
          wires: [wire(93, 54, 91), wire(94, 92, 64)] })]),
      leaf(T.activeFrame, [1]),
    ] };
    const vi = decode({ nodes: [disable], plane: [panelTerm(20, 90), panelTerm(22, 92)], wires: [wire(30, 20, 51), wire(31, 61, 22)] },
      { descs: [numDesc(0x03)], top: [0] });
    const s = vi.diagram.nodes.find((n) => n.kind === 'structure') as DecodedStructure;
    expect(s.structure).toBe('disable');
    expect(s.tunnels).toEqual([{ id: 't52', dir: 'in', type: { k: 'i32' } }, { id: 't62', dir: 'out', type: { k: 'i32' }, useDefault: true }]);
    expect(s.frames.map((f) => !!f.enabled)).toEqual([false, true]);
    expect(s.frames[1].diagram.wires.map((w) => `${w.from.node}.${w.from.port}>${w.to.node}.${w.to.port}`))
      .toEqual(['@frame.tunnel:t52>n90.in:0', 'n90.out:0>@frame.tunnel:t62']);
    expect(vi.diagram.wires.map((w) => `${w.from.node}.${w.from.port}>${w.to.node}.${w.to.port}`))
      .toEqual(['t20.value>n50.tunnel:t52', 'n50.tunnel:t62>t22.value']);
  });
});

describe('real-file decoder: loop tunnel modes and the For loop stop (FORMAT-NOTES.md 3.7.14)', () => {
  const arr = (elem: number) => desc(0x40, [...u16(1), 0xff, 0xff, 0xff, 0xff, ...u16(elem)]);
  const innerTerm = (u: number, owner: number): HNode => ({ tag: T.object, cls: C.term, uid: u, kids: [{ tag: T.owner, uid: owner }] });
  const konst = (u: number, ty: number): HNode => ({ tag: T.object, cls: C.term, uid: u, kids: [{ tag: T.owner, cls: C.constant, uid: u + 1000,
    kids: [leaf(T.typeIndex, [ty])] }] });
  // A For loop: a concatenating out tunnel (0x27F = 2), an indexing out tunnel whose types are not known (0x27F = 1),
  // a conditional out tunnel (0x283) with its condition terminal (class 374, 0xAA back to the tunnel), and a stop
  // terminal (0x1BE) set to stop if true.
  function loopVi(stopFlags: number): DecodedVi {
    const tunnel = (u: number, owner: number, innerU: number, ty: number, kids: HNode[]) => term(u, { out: true, innerCls: C.loopTunnel, innerUid: owner,
      inner: [list(T.termList, [ref(innerU), ref(u)]), leaf(T.typeIndex, [ty]), ...kids] });
    const loop: HNode = { tag: T.object, cls: C.forLoop, uid: 50, kids: [
      list(T.termList, [
        tunnel(53, 54, 61, 2, [leaf(T.indexFlag, [2])]),
        tunnel(55, 56, 62, 3, [leaf(T.indexFlag, [1]), { tag: T.condTerminal, uid: 57 }]),
        term(58, { innerCls: C.loopCondition, innerUid: 57, inner: [list(T.termList, [ref(63), ref(58)]), { tag: T.tunnelBack, uid: 56 }] }),
        tunnel(65, 66, 67, 4, [leaf(T.indexFlag, [1])]),
      ]),
      { tag: T.loopStop, cls: 37, uid: 59, kids: [leaf(T.flags, [0, (stopFlags >> 16) & 255, 0, 0]), list(T.termList, [ref(64)])] },
      list(T.frames, [frame(70, { plane: [innerTerm(61, 54), innerTerm(62, 56), innerTerm(63, 57), innerTerm(64, 59), innerTerm(67, 66),
        konst(100, 2), konst(101, 1), konst(102, 5)],
      wires: [wire(80, 100, 61), wire(81, 101, 62), wire(82, 102, 63, 64)] })]),
    ] };
    // Types: 1 i32, 2 [i32], 3 [i32] (indexed i32), 4 [void-element list], 5 bool.
    return decode({ nodes: [loop] }, { descs: [numDesc(0x03), arr(0), arr(0), desc(0x40, [...u16(1), 0xff, 0xff, 0xff, 0xff, ...u16(9)]), desc(0x21)],
      top: [0, 1, 2, 3, 4] });
  }

  it('reads concatenating, indexing and conditional out tunnels, and the condition wire goes to its tunnel', () => {
    const vi = loopVi(0x10000);
    const s = vi.diagram.nodes[0] as DecodedStructure;
    expect(s.tunnels.map((t) => `${t.id}:${t.dir}:${t.mode}`)).toEqual(['t54:out:concat', 't56:out:conditional', 't66:out:index']);
    expect(s.frames[0].diagram.wires.map((w) => `${w.from.node}>${w.to.node}.${w.to.port}`)).toEqual(
      ['c100>@frame.tunnel:t54', 'c101>@frame.tunnel:t56', 'c102>@frame.cond:t56', 'c102>@frame.stop']);
    expect((vi.warnings ?? []).filter((m) => /not decoded/.test(m))).toEqual([]);
  });

  it('a For loop with a stop terminal reads its sense like a While loop (bit 0x10000: stop if true)', () => {
    expect(loopVi(0x10000).diagram.nodes[0]).toMatchObject({ structure: 'for', stopTerminal: true, stopWhen: 'true' });
    expect(loopVi(0).diagram.nodes[0]).toMatchObject({ structure: 'for', stopTerminal: true, stopWhen: 'false' });
  });
});

describe('real-file decoder: error clusters', () => {
  const errDescs = [desc(0x21, [], 'status'), numDesc(0x03, 'code'), desc(0x30, [0xff, 0xff, 0xff, 0xff], 'source'), clusterDesc([0, 1, 2], 'error in')];

  it('a Case wired to an error selects on it directly: entry 0 is the No Error frame, 1 the Error frame', () => {
    const selector = term(51, { wiredIn: true, innerCls: C.caseSelector, innerUid: 52, inner: [list(T.termList, [ref(55), ref(56), ref(51)]), leaf(T.typeIndex, [1])] });
    const caseNode: HNode = { tag: T.object, cls: C.caseStructure, uid: 50, kids: [
      list(T.termList, [selector]),
      list(T.frames, [frame(60, {}), frame(70, {})]),
      list(T.caseEntries, [{ tag: T.object, cls: 930, kids: [leaf(T.entryLow, [1]), leaf(T.entryHigh, [1]), leaf(T.entryFrame, [0])] },
        { tag: T.object, cls: 930, kids: [leaf(T.entryFrame, [1])] }]),
    ] };
    const vi = decode({ nodes: [caseNode], plane: [panelTerm(20, 90)], wires: [wire(30, 20, 51)] }, { descs: errDescs, top: [3] });
    const s = vi.diagram.nodes.find((n) => n.kind === 'structure') as DecodedStructure;
    expect(s.frames.map((f) => f.selector)).toEqual([['Error'], ['No Error']]);
    expect(vi.diagram.nodes.filter((n) => n.kind === 'function')).toEqual([]);
    expect(vi.diagram.wires.map((w) => `${w.from.node}>${w.to.node}.${w.to.port}`)).toEqual(['t20>n50.select']);
  });

  it('Unbundle By Name on an error names its elements status, code and source', () => {
    const el = (u: number, field: number, out: boolean) => term(u, { out, innerUid: u + 1, inner: [leaf(T.fieldIndex, [field])] });
    const node: HNode = { tag: T.object, cls: C.byName, uid: 40, kids: [
      list(T.termList, [term(41, { wiredIn: true, innerUid: 42, inner: [leaf(T.typeIndex, [1])] }), el(43, 0, true), el(45, 2, true)]),
      { tag: T.mainTerm, uid: 42 }, list(T.elementList, [ref(44), ref(46)])] };
    const vi = decode({ nodes: [node], plane: [panelTerm(20, 90)], wires: [wire(30, 20, 41)] }, { descs: errDescs, top: [3] });
    const f = vi.diagram.nodes.find((n) => n.kind === 'function') as DecodedFunction;
    expect(f.name).toBe('Unbundle By Name');
    expect(f.terms.filter((t) => t.dir === 'out').map((t) => t.name)).toEqual(['status', 'source']);
  });
});

describe('real-file decoder: numeric representations (FORMAT-NOTES.md 3.8.3)', () => {
  it('reads each numeric code as its own LabFlow kind, with constant values in that kind', () => {
    const be = (bytes: number[]) => bytes;
    const f32 = (x: number) => { const b = Buffer.alloc(4); b.writeFloatBE(x); return [...b]; };
    const f64 = (x: number) => { const b = Buffer.alloc(8); b.writeDoubleBE(x); return [...b]; };
    const consts: [number, number[]][] = [
      [0x01, be([0xfb])], // i8 -5
      [0x08, be([0x80, 0, 0, 0, 0, 0, 0, 1])], // u64 2^63 + 1
      [0x09, f32(1.5)],
      [0x0b, []], // extended: no value read, the default
      [0x0c, [...f32(1.5), ...f32(-2)]],
      [0x0d, [...f64(0.25), ...f64(4)]],
    ];
    const plane = consts.map(([, data], k) => ({ tag: T.object, cls: C.term, uid: 100 + k, kids: [{ tag: T.owner, cls: C.constant, uid: 200 + k,
      kids: [leaf(T.typeIndex, [k + 1]), ...(data.length ? [leaf(T.data, data)] : [])] }] }));
    const vi = decode({ plane }, { descs: consts.map(([code]) => numDesc(code)), top: consts.map((_, k) => k) });
    const got = vi.diagram.nodes.map((n) => (n.kind === 'constant' ? [n.type.k, n.value] : undefined));
    expect(got).toEqual([['i8', -5], ['u64', 2n ** 63n + 1n], ['f32', 1.5], ['ext', undefined], ['c64', { re: 1.5, im: -2 }],
      ['c128', { re: 0.25, im: 4 }]]);
  });
});

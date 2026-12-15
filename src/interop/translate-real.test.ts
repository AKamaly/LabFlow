// Translator cases for shapes the real-file reader produces (src/interop/lvdecode.ts), on hand-built decoded models.
//
// LabVIEW is a trademark of National Instruments.
import { describe, expect, it } from 'vitest';
import { compile } from '../engine/compile';
import { FakeClock } from '../engine/registry';
import { run } from '../engine/scheduler';
import type { ProgramDoc } from '../shared/model/types';
import type { DecodedVi } from './decoded';
import { fullRegistry } from './fidelity';
import { checkFunctionMap, FunctionMap, loadFunctionMap } from './function-map';
import { translateDecoded, type TranslateContext } from './translate';

const map = loadFunctionMap();
const reg = fullRegistry();
const ctx: TranslateContext = { map, resolveSubVi: () => null };

function compiles(doc: ProgramDoc): string[] {
  const r = compile('/t/root.lfp', (p) => (p === '/t/root.lfp' ? doc : undefined), reg);
  return r.ok ? [] : r.errors.map((e) => e.message);
}

describe('library calls read by connector slot', () => {
  it('maps through the slot table: Error Cluster From Error Code.vi', () => {
    const vi: DecodedVi = { name: 'Make.vi', connector: [], panel: { objects: [
      { id: 'fp1', role: 'indicator', style: 'error', label: 'error out', x: 0, y: 0, type: { k: 'error' } }] },
    diagram: { nodes: [
      { kind: 'constant', id: 'c1', type: { k: 'i32' }, value: 5001 },
      { kind: 'constant', id: 'c2', type: { k: 'string' }, value: 'bad' },
      { kind: 'subvi', id: 'n1', name: 'Error Cluster From Error Code.vi', terms: [
        { dir: 'out', index: 0, slot: 0, type: { k: 'error' } }, { dir: 'in', index: 6, slot: 6, type: { k: 'error' } },
        { dir: 'in', index: 8, slot: 8, type: { k: 'string' } }, { dir: 'in', index: 9, slot: 9, type: { k: 'i32' } }] },
      { kind: 'terminal', id: 't1', object: 'fp1' }],
    wires: [{ from: { node: 'c1', port: 'value' }, to: { node: 'n1', port: 'in:9' } },
      { from: { node: 'c2', port: 'value' }, to: { node: 'n1', port: 'in:8' } },
      { from: { node: 'n1', port: 'out:0' }, to: { node: 't1', port: 'value' } }] } };
    const { program, report } = translateDecoded(vi, ctx);
    const n = program.diagram.nodes.find((x) => x.kind === 'err.make')!;
    expect(n).toBeDefined();
    expect(program.diagram.wires.filter((w) => w.to.node === n.id).map((w) => w.to.port).sort()).toEqual(['code', 'source']);
    expect(report.unmapped).toEqual([]);
    expect(compiles(program)).toEqual([]);
  });

  it('an entry with no slot table is not applied to a call read by slot', () => {
    const vi: DecodedVi = { name: 'P.vi', connector: [], panel: { objects: [] }, diagram: { nodes: [
      { kind: 'subvi', id: 'n1', name: 'Polynomial Evaluation.vi', terms: [{ dir: 'in', index: 2, slot: 2 }, { dir: 'out', index: 1, slot: 1 }] }],
    wires: [] } };
    const { report } = translateDecoded(vi, ctx);
    expect(report.unmapped).toEqual([{ name: 'Polynomial Evaluation.vi', count: 1 }]);
  });

  it('checks pass through, merged error and type only settings', () => {
    const bad = { entries: [{ source: { name: 'X' }, target: { kind: 'var.deleteAttr' }, fidelity: 'exact' as const,
      ports: [{ dir: 'in' as const, from: 0, to: 'variant' }, { dir: 'out' as const, from: 0, to: 'variant' }],
      passThrough: [{ from: 1, to: 0 }], mergeError: { from: 0, port: 'nope' }, typeOnly: [2] }] };
    expect(checkFunctionMap(new FunctionMap(bad.entries), reg)).toEqual([
      '"X" -> var.deleteAttr: type only inputs need typeFrom.',
      '"X" -> var.deleteAttr: output 0 is both a port and a pass through.',
      '"X" -> var.deleteAttr: the merged error port "nope" does not exist.',
      '"X" -> var.deleteAttr: input 0 is both a port and the error merged.',
      '"X" -> var.deleteAttr: no output terminal maps to the merged error port.',
    ]);
  });

  it('the shipped slot tables name real ports', () => {
    expect(checkFunctionMap(map, reg)).toEqual([]);
    expect(map.entries.filter((e) => e.slotPorts).length).toBeGreaterThan(0);
  });
});

describe('disable structures', () => {
  it('only the saved active frame runs; an output it leaves unwired gives the default value', () => {
    const vi: DecodedVi = { name: 'D.vi', connector: [], panel: { objects: [
      { id: 'fp1', role: 'indicator', style: 'numeric', label: 'out', x: 0, y: 0, type: { k: 'i32' } }] },
    diagram: { nodes: [
      { kind: 'structure', structure: 'disable', id: 's1', x: 0, y: 0, w: 100, h: 100,
        tunnels: [{ id: 'tA', dir: 'out', type: { k: 'i32' }, useDefault: true }],
        frames: [
          { diagram: { nodes: [{ kind: 'constant', id: 'c1', type: { k: 'i32' }, value: 7 }],
            wires: [{ from: { node: 'c1', port: 'value' }, to: { node: '@frame', port: 'tunnel:tA' } }] } },
          { enabled: true, diagram: { nodes: [], wires: [] } }] },
      { kind: 'terminal', id: 't1', object: 'fp1' }],
    wires: [{ from: { node: 's1', port: 'tunnel:tA' }, to: { node: 't1', port: 'value' } }] } };
    const { program } = translateDecoded(vi, ctx);
    const d = program.diagram.nodes.find((x) => x.kind === 'disable.always')!;
    expect(d.frames?.map((f) => f.config?.['enabled'])).toEqual([false, true]);
    expect(d.frames?.[1].diagram.nodes.map((x) => [x.kind, x.config?.['value']])).toEqual([['const', 0]]);
    expect(compiles(program)).toEqual([]);
  });
});

describe('variant attribute functions', () => {
  const fnode = (id: string, name: string, ins: string[], outs: string[]) => ({ kind: 'function' as const, id, name, terms: [
    ...ins.map((k, index) => ({ dir: 'in' as const, index, type: { k } as never })),
    ...outs.map((k, index) => ({ dir: 'out' as const, index, type: { k } as never }))] });
  const w = (a: string, ap: string, b: string, bp: string) => ({ from: { node: a, port: ap }, to: { node: b, port: bp } });
  const ind = (id: string, label: string, k: string) => ({ id, role: 'indicator' as const, style: 'numeric', label, x: 0, y: 0, type: { k } as never });

  // To Variant, Set, Get, Delete chained through the repeated variant and error outputs, as real diagrams wire them.
  const vi: DecodedVi = { name: 'Dict.vi', connector: [], panel: { objects: [
    { id: 'fpE', role: 'control', style: 'error', label: 'error in', x: 0, y: 0, type: { k: 'error' } },
    ind('fpV', 'value', 'i32'), ind('fpF', 'found', 'bool'), ind('fpD', 'deleted', 'bool'), ind('fpO', 'error out', 'error')] },
  diagram: { nodes: [
    { kind: 'constant', id: 'c0', type: { k: 'string' }, value: '' },
    { kind: 'constant', id: 'cK', type: { k: 'string' }, value: 'k' },
    { kind: 'constant', id: 'c42', type: { k: 'i32' }, value: 42 },
    { kind: 'constant', id: 'cDef', type: { k: 'i32' }, value: -1 },
    fnode('to', 'To Variant', ['string'], ['variant']),
    fnode('set', 'Set Variant Attribute', ['variant', 'string', 'i32', 'error'], ['variant', 'bool', 'error']),
    fnode('get', 'Get Variant Attribute', ['variant', 'string', 'i32', 'error'], ['variant', 'bool', 'i32', 'error']),
    fnode('del', 'Delete Variant Attribute', ['variant', 'string', 'error'], ['variant', 'bool', 'error']),
    { kind: 'terminal', id: 'tE', object: 'fpE' }, { kind: 'terminal', id: 'tV', object: 'fpV' }, { kind: 'terminal', id: 'tF', object: 'fpF' },
    { kind: 'terminal', id: 'tD', object: 'fpD' }, { kind: 'terminal', id: 'tO', object: 'fpO' }],
  wires: [
    w('c0', 'value', 'to', 'in:0'), w('to', 'out:0', 'set', 'in:0'), w('cK', 'value', 'set', 'in:1'), w('c42', 'value', 'set', 'in:2'),
    w('tE', 'value', 'set', 'in:3'),
    w('set', 'out:0', 'get', 'in:0'), w('cK', 'value', 'get', 'in:1'), w('cDef', 'value', 'get', 'in:2'), w('set', 'out:2', 'get', 'in:3'),
    w('get', 'out:2', 'tV', 'value'), w('get', 'out:1', 'tF', 'value'),
    w('get', 'out:0', 'del', 'in:0'), w('cK', 'value', 'del', 'in:1'), w('get', 'out:3', 'del', 'in:2'),
    w('del', 'out:1', 'tD', 'value'), w('del', 'out:2', 'tO', 'value')] } };

  async function runIt(errIn: unknown): Promise<Record<string, unknown>> {
    const { program, report } = translateDecoded(vi, ctx);
    expect(report.unmapped).toEqual([]);
    const c = compile('/t/root.lfp', (p) => (p === '/t/root.lfp' ? program : undefined), reg);
    if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('; '));
    const byLabel = new Map(program.panel.items.map((i) => [i.label, i.id]));
    const out = new Map<string, unknown>();
    const none = async () => { throw new Error('no sessions'); };
    const io = { readControl: (_p: string, _c: string, item: string) => (item === byLabel.get('error in') ? errIn : undefined),
      writeIndicator: (_p: string, _c: string, item: string, v: unknown) => { out.set(item, v); }, emit: () => {},
      ui: { dialog: async () => undefined, printToPdf: none },
      sessions: { open: none, query: none, write: none, read: none, close: async () => {}, closeAll: async () => {}, clear: none,
        discover: async () => [], info: () => ({ resource: '', simulated: true }) } };
    const h = run(c.graph, io as never, 'variant-test', { clock: new FakeClock(0) });
    const res = await h.done;
    expect(res.error?.message).toBeUndefined();
    return Object.fromEntries([...byLabel].map(([label, id]) => [label, out.get(id!)]));
  }

  it('maps To Variant, Set, Get and Delete with the repeated outputs rewired to their inputs', async () => {
    const r = await runIt({ status: false, code: 0, source: '' });
    expect(r['value']).toBe(42);
    expect(r['found']).toBe(true);
    expect(r['deleted']).toBe(true);
    expect((r['error out'] as { status: boolean }).status).toBe(false);
  });

  it('an incoming error comes out first (merged ahead of the lookup\'s own error)', async () => {
    const r = await runIt({ status: true, code: 7, source: 'upstream' });
    expect(r['error out']).toMatchObject({ status: true, code: 7 });
  });

  it('Get Variant Attribute with lists out (name unwired: all names and values) stays unmapped', () => {
    const one: DecodedVi = { name: 'All.vi', connector: [], panel: { objects: [] }, diagram: { nodes: [
      fnode('g', 'Get Variant Attribute', ['variant', 'string', 'variant', 'error'], ['variant', 'array', 'array', 'error'])], wires: [] } };
    expect(translateDecoded(one, ctx).report.unmapped).toEqual([{ name: 'Get Variant Attribute', count: 1 }]);
  });

  it('Variant To Data takes its type from the output and does not carry the type input wire', () => {
    const one: DecodedVi = { name: 'V2D.vi', connector: [], panel: { objects: [] }, diagram: { nodes: [
      { kind: 'constant', id: 'cT', type: { k: 'string' }, value: '' },
      fnode('v', 'Variant To Data', ['variant', 'string', 'error'], ['string', 'error'])], wires: [w('cT', 'value', 'v', 'in:1')] } };
    const { program, report } = translateDecoded(one, ctx);
    const n = program.diagram.nodes.find((x) => x.kind === 'var.from')!;
    expect(n.config['type']).toEqual({ k: 'string' });
    expect(program.diagram.wires).toEqual([]);
    expect(report.warnings.filter((x) => x.includes('dropped'))).toEqual([]);
  });
});

describe('bundle into a wired record', () => {
  const REC = { k: 'record', fields: [{ name: 'name', type: { k: 'string' } }, { name: 'volts', type: { k: 'f64' } }, { name: 'n', type: { k: 'i32' } }] } as const;
  const vi = (elems: { name: string; type: { k: 'f64' | 'i32' }; value: number }[]): DecodedVi => ({ name: 'B.vi', connector: [], panel: { objects: [
    { id: 'fpR', role: 'control', style: 'cluster', label: 'rec in', x: 0, y: 0, type: REC as never, value: { name: 'dmm', volts: 1, n: 3 } },
    { id: 'fpO', role: 'indicator', style: 'cluster', label: 'rec out', x: 0, y: 0, type: REC as never }] },
  diagram: { nodes: [
    ...elems.map((e, k) => ({ kind: 'constant' as const, id: `c${k}`, type: e.type, value: e.value })),
    { kind: 'function', id: 'b', name: 'Bundle By Name', terms: [
      { dir: 'in', index: 0, type: REC as never }, ...elems.map((e, k) => ({ dir: 'in' as const, index: k + 1, name: e.name, type: e.type })),
      { dir: 'out', index: 0, type: REC as never }] },
    { kind: 'terminal', id: 'tR', object: 'fpR' }, { kind: 'terminal', id: 'tO', object: 'fpO' }],
  wires: [{ from: { node: 'tR', port: 'value' }, to: { node: 'b', port: 'in:0' } },
    ...elems.map((_, k) => ({ from: { node: `c${k}`, port: 'value' }, to: { node: 'b', port: `in:${k + 1}` } })),
    { from: { node: 'b', port: 'out:0' }, to: { node: 'tO', port: 'value' } }] } });

  async function out(doc: ProgramDoc): Promise<unknown> {
    const c = compile('/t/root.lfp', (p) => (p === '/t/root.lfp' ? doc : undefined), reg);
    if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('; '));
    const values = new Map<string, unknown>();
    const none = async () => { throw new Error('no sessions'); };
    const ids = new Map(doc.panel.items.map((i) => [i.label, i]));
    const io = { readControl: (_p: string, _c: string, item: string) => doc.panel.items.find((i) => i.id === item)?.value,
      writeIndicator: (_p: string, _c: string, item: string, v: unknown) => { values.set(item, v); }, emit: () => {},
      ui: { dialog: async () => undefined, printToPdf: none },
      sessions: { open: none, query: none, write: none, read: none, close: async () => {}, closeAll: async () => {}, clear: none,
        discover: async () => [], info: () => ({ resource: '', simulated: true }) } };
    const res = await run(c.graph, io as never, 'bundle-test', { clock: new FakeClock(0) }).done;
    expect(res.error?.message).toBeUndefined();
    return values.get(ids.get('rec out')!.id);
  }

  it('sets the named fields and keeps the others (a chain of in-place field edits)', async () => {
    const { program, report } = translateDecoded(vi([{ name: 'volts', type: { k: 'f64' }, value: 5 }, { name: 'n', type: { k: 'i32' }, value: 9 }]), ctx);
    expect(report.fidelity).toBe('exact');
    expect(program.diagram.nodes.filter((x) => x.kind === 'inplace')).toHaveLength(2);
    expect(await out(program)).toEqual({ name: 'dmm', volts: 5, n: 9 });
  });

  it('with no element the record passes through', async () => {
    const { program } = translateDecoded(vi([]), ctx);
    expect(await out(program)).toEqual({ name: 'dmm', volts: 1, n: 3 });
  });
});

/** Translates, compiles and runs a decoded VI with control values by label; gives the indicator values by label. */
async function runDecoded(vi: DecodedVi, controls: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const { program, report } = translateDecoded(vi, ctx);
  expect(report.unmapped).toEqual([]);
  const c = compile('/t/root.lfp', (p) => (p === '/t/root.lfp' ? program : undefined), reg);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('; '));
  const byLabel = new Map(program.panel.items.map((i) => [i.label, i.id]));
  const byId = new Map(program.panel.items.map((i) => [i.id, i.label]));
  const out = new Map<string, unknown>();
  const none = async () => { throw new Error('no sessions'); };
  const io = { readControl: (_p: string, _c: string, item: string) => controls[byId.get(item) ?? ''],
    writeIndicator: (_p: string, _c: string, item: string, v: unknown) => { out.set(item, v); }, emit: () => {},
    ui: { dialog: async () => undefined, printToPdf: none },
    sessions: { open: none, query: none, write: none, read: none, close: async () => {}, closeAll: async () => {}, clear: none,
      discover: async () => [], info: () => ({ resource: '', simulated: true }) } };
  const h = run(c.graph, io as never, 'real-test', { clock: new FakeClock(0) });
  const res = await h.done;
  expect(res.error?.message).toBeUndefined();
  return Object.fromEntries([...byLabel].map(([label, id]) => [label, out.get(id!)]));
}

const I32 = { k: 'i32' } as const;
const BOOL = { k: 'bool' } as const;
const ERR = { k: 'error' } as const;
const listOf = (of: object) => ({ k: 'array', of }) as never;
const panelItem = (id: string, role: 'control' | 'indicator', label: string, type: object) =>
  ({ id, role, style: role === 'control' ? 'numeric' : 'numeric', label, x: 0, y: 0, type: type as never });
const wire2 = (a: string, ap: string, b: string, bp: string) => ({ from: { node: a, port: ap }, to: { node: b, port: bp } });
const fnode2 = (id: string, name: string, ins: object[], outs: object[], names: (string | undefined)[] = []) => ({ kind: 'function' as const, id, name,
  terms: [...ins.map((type, index) => ({ dir: 'in' as const, index, type: type as never })),
    ...outs.map((type, index) => ({ dir: 'out' as const, index, type: type as never, ...(names[index] ? { name: names[index] } : {}) }))] });

describe('loop tunnels and the For loop stop terminal', () => {
  // For i in 0..4: a conditional tunnel keeps i when i > 1, a concatenating tunnel joins [i, i], the loop stops after i = 3.
  const vi: DecodedVi = { name: 'Loops.vi', connector: [], panel: { objects: [
    panelItem('fpK', 'indicator', 'kept', listOf(I32)), panelItem('fpC', 'indicator', 'joined', listOf(I32))] },
  diagram: { nodes: [
    { kind: 'constant', id: 'n5', type: I32, value: 5 },
    { kind: 'structure', structure: 'for', id: 'L', frames: [{ diagram: { nodes: [
      { kind: 'constant', id: 'one', type: I32, value: 1 }, { kind: 'constant', id: 'three', type: I32, value: 3 },
      fnode2('gt', 'Greater?', [I32, I32], [BOOL]), fnode2('eq', 'Equal?', [I32, I32], [BOOL]),
      fnode2('ba', 'Build Array', [I32, I32], [listOf(I32)])],
    wires: [wire2('@frame', 'i', 'gt', 'in:0'), wire2('one', 'value', 'gt', 'in:1'), wire2('gt', 'out:0', '@frame', 'cond:tK'),
      wire2('@frame', 'i', '@frame', 'tunnel:tK'), wire2('@frame', 'i', 'ba', 'in:0'), wire2('@frame', 'i', 'ba', 'in:1'),
      wire2('ba', 'out:0', '@frame', 'tunnel:tC'), wire2('@frame', 'i', 'eq', 'in:0'), wire2('three', 'value', 'eq', 'in:1'),
      wire2('eq', 'out:0', '@frame', 'stop')] } }],
    tunnels: [{ id: 'tK', dir: 'out', mode: 'conditional', type: listOf(I32) }, { id: 'tC', dir: 'out', mode: 'concat', type: listOf(I32) }],
    stopTerminal: true, stopWhen: 'true' },
    { kind: 'terminal', id: 'tk', object: 'fpK' }, { kind: 'terminal', id: 'tc', object: 'fpC' }],
  wires: [wire2('n5', 'value', 'L', 'count'), wire2('L', 'tunnel:tK', 'tk', 'value'), wire2('L', 'tunnel:tC', 'tc', 'value')] } };

  it('carries conditional and concatenating tunnels and the stop terminal over, and runs as the source would', async () => {
    const { program } = translateDecoded(vi, ctx);
    const loop = program.diagram.nodes.find((n) => n.kind === 'loop.for')!;
    expect(loop.config).toMatchObject({ stopTerminal: true, stopWhen: 'true',
      tunnels: [{ id: 'tK', dir: 'out', mode: 'conditional' }, { id: 'tC', dir: 'out', mode: 'concat' }] });
    const r = await runDecoded(vi);
    expect(r['kept']).toEqual([2, 3]);
    expect(r['joined']).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });
});

describe('error clusters', () => {
  const errIn = panelItem('fpE', 'control', 'error in', ERR);
  const caseVi: DecodedVi = { name: 'OnError.vi', connector: [], panel: { objects: [errIn, panelItem('fpR', 'indicator', 'result', I32)] },
    diagram: { nodes: [
      { kind: 'terminal', id: 'te', object: 'fpE' },
      { kind: 'structure', structure: 'case', id: 'C', tunnels: [{ id: 'r', dir: 'out', type: I32 }], frames: [
        { selector: ['Error'], diagram: { nodes: [{ kind: 'constant', id: 'e1', type: I32, value: 1 }], wires: [wire2('e1', 'value', '@frame', 'tunnel:r')] } },
        { selector: ['No Error'], diagram: { nodes: [{ kind: 'constant', id: 'e0', type: I32, value: 0 }], wires: [wire2('e0', 'value', '@frame', 'tunnel:r')] } }] },
      { kind: 'terminal', id: 'tr', object: 'fpR' }],
    wires: [wire2('te', 'value', 'C', 'select'), wire2('C', 'tunnel:r', 'tr', 'value')] } };

  it('a Case on an error selects the Error or the No Error frame by the status', async () => {
    expect((await runDecoded(caseVi, { 'error in': { status: true, code: 7, source: 'x' } }))['result']).toBe(1);
    expect((await runDecoded(caseVi, { 'error in': { status: false, code: 7, source: 'x' } }))['result']).toBe(0);
  });

  const unbundleVi = (name: string, names: (string | undefined)[], use: number): DecodedVi => ({ name: 'Status.vi', connector: [],
    panel: { objects: [errIn, panelItem('fpS', 'indicator', 'status', BOOL)] },
    diagram: { nodes: [{ kind: 'terminal', id: 'te', object: 'fpE' }, fnode2('u', name, [ERR], names.map(() => ({ k: 'void' })), names),
      { kind: 'terminal', id: 'ts', object: 'fpS' }],
    wires: [wire2('te', 'value', 'u', 'in:0'), wire2('u', `out:${use}`, 'ts', 'value')] } });

  it('Unbundle By Name taking only status from an error becomes a Case on the error', async () => {
    const vi = unbundleVi('Unbundle By Name', ['status'], 0);
    expect(translateDecoded(vi, ctx).program.diagram.nodes.some((n) => n.kind === 'case')).toBe(true);
    expect((await runDecoded(vi, { 'error in': { status: true, code: 7, source: 'x' } }))['status']).toBe(true);
    expect((await runDecoded(vi, { 'error in': { status: false, code: 0, source: '' } }))['status']).toBe(false);
  });

  it('plain Unbundle of an error reads its first element as status; code or source in use keeps the old translation', async () => {
    expect((await runDecoded(unbundleVi('Unbundle', [undefined, undefined, undefined], 0), { 'error in': { status: true, code: 1, source: '' } }))['status']).toBe(true);
    const code = translateDecoded(unbundleVi('Unbundle By Name', ['code'], 0), ctx).program;
    expect(code.diagram.nodes.some((n) => n.kind === 'case')).toBe(false);
  });
});

describe('Type Cast', () => {
  const castVi = (from: object, to: object): DecodedVi => ({ name: 'Cast.vi', connector: [], panel: { objects: [
    panelItem('fpX', 'control', 'x', from), panelItem('fpY', 'indicator', 'y', to)] },
  diagram: { nodes: [{ kind: 'terminal', id: 'tx', object: 'fpX' }, { kind: 'constant', id: 'ty', type: to as never, value: undefined },
    fnode2('tc', 'Type Cast', [from, to], [to]), { kind: 'terminal', id: 'tyo', object: 'fpY' }],
  wires: [wire2('tx', 'value', 'tc', 'in:0'), wire2('ty', 'value', 'tc', 'in:1'), wire2('tc', 'out:0', 'tyo', 'value')] } });

  it('maps to data.typeCast with the type input read from the file, and reinterprets big-endian bytes', async () => {
    const vi = castVi(listOf({ k: 'u16' }), listOf({ k: 'u8' }));
    const node = translateDecoded(vi, ctx).program.diagram.nodes.find((n) => n.kind === 'data.typeCast')!;
    expect(node.config['type']).toEqual(listOf({ k: 'u8' }));
    expect((await runDecoded(vi, { x: [107, 3] }))['y']).toEqual([0, 107, 0, 3]);
  });

  it('a record cast stays unmapped: data.typeCast takes numbers, true/false, text and lists of them only', () => {
    const rec = { k: 'record', fields: [{ name: 'a', type: { k: 'u8' } }, { name: 'b', type: { k: 'u8' } }] };
    expect(translateDecoded(castVi(rec, { k: 'u16' }), ctx).report.unmapped).toEqual([{ name: 'Type Cast', count: 1 }]);
  });
});

import { describe, expect, it } from 'vitest';
import { compile } from '../engine/compile';
import { UNMAPPED_KIND, listUntranslated, untranslatedMessage } from '../engine/nodes/interop';
import { parseProgram, serializeProgram } from '../shared/model/schema';
import type { DiagramNode, ProgramDoc } from '../shared/model/types';
import { makeRsrc } from '../../test/fixtures/interop/make-rsrc';
import { BOOL, ctl, dia, F64, fn, I32, ind, k, list, STR, subvi, SYNTHETIC_SUITE, term, vi, w } from '../../test/fixtures/interop/synthetic-vis';
import { InteropError } from './bytes';
import { EMPTY_PROFILE, type InteropProfile } from './format';
import { fullRegistry, runCase, translateCase, valuesEqual, type FidelityCase } from './fidelity';
import { loadFunctionMap } from './function-map';
import { connectorIds, translateDecoded, translateVi, type TranslateContext } from './translate';

const map = loadFunctionMap();
const ctx = (extra: Partial<TranslateContext> = {}): TranslateContext => ({ map, resolveSubVi: () => null, ...extra });
const byCase = (name: string): FidelityCase => SYNTHETIC_SUITE.find((c) => c.name === name)!;
const nodes = (doc: ProgramDoc): DiagramNode[] => {
  const out: DiagramNode[] = [];
  const walk = (ns: DiagramNode[]) => ns.forEach((n) => { out.push(n); n.frames?.forEach((f) => walk(f.diagram.nodes)); });
  walk(doc.diagram.nodes);
  return out;
};

describe('translator, per synthetic case', () => {
  for (const c of SYNTHETIC_SUITE) {
    it(`${c.name}: translates to a valid program, compiles${c.expected ? ', runs and matches the recorded outputs' : ' apart from the known placeholders'}`, async () => {
      const r = await runCase(c, map);
      for (const doc of r.programs.values()) expect(parseProgram(serializeProgram(doc)).ok).toBe(true);
      expect(r.errors).toEqual([]);
      expect(r.compileOk).toBe(true);
      if (c.expected) {
        expect(r.mismatches).toEqual([]);
        expect(r.outputsEqual).toBe(true);
      } else {
        expect(r.outputsEqual).toBeNull();
      }
    });
  }
});

describe('translator details', () => {
  it('panel objects keep position, size, label, default value and the nearest kind; no colours', () => {
    const v = vi('Panel.vi', [
      ctl('gain', F64, { style: 'knob', x: 37, y: 41, w: 120, h: 120, value: 2.5, min: 0, max: 10 }),
      ctl('Run', BOOL, { style: 'button' }),
      ind('Ok', BOOL),
      ctl('Mode', { k: 'enum', items: ['Slow', 'Fast'] }, { value: 1 }),
      ctl('Note', STR, { style: 'string-multiline' }),
      ind('Trace', list(F64), { style: 'graph' }),
      ctl('Odd', F64, { style: 'mystery dial' }),
    ], dia([], []));
    const { program, report } = translateDecoded(v, ctx());
    const it = (label: string) => program.panel.items.find((i) => i.label === label)!;
    expect(it('gain')).toMatchObject({ kind: 'slider', x: 40, y: 40, w: 120, h: 120, value: 2.5, props: { min: 0, max: 10 } });
    expect(it('Run')).toMatchObject({ kind: 'button', props: { mechanical: 'latch' } });
    expect(it('Ok')).toMatchObject({ kind: 'led', role: 'indicator' });
    expect(it('Mode')).toMatchObject({ kind: 'enum', value: 1, props: { items: ['Slow', 'Fast'] } });
    expect(it('Note').kind).toBe('textArea');
    expect(it('Trace').kind).toBe('graph');
    expect(it('Odd').kind).toBe('numeric');
    expect(report.warnings).toContain('Panel item "Odd": the "mystery dial" look has no LabFlow match; it shows as numeric.');
    expect(JSON.stringify(program.panel.items)).not.toMatch(/colou?r|font/i);
  });

  it('the connector pane becomes the connector order, the icon a text icon with the VI name, comments become notes', () => {
    const c = byCase('add-two');
    const { program } = translateDecoded(c.vis[0], ctx());
    expect(program.connector).toEqual({ inputs: ['a', 'b'], outputs: ['sum'] });
    expect(program.icon).toEqual({ text: 'Add Two', glyph: 'none' });
    expect(program.name).toBe('Add Two');
    expect(program.diagram.notes).toEqual([{ id: 'note1', x: 104, y: 104, text: 'Adds the two inputs.' }]);
    expect(connectorIds(c.vis[0])).toEqual(program.connector);
  });

  it('positions are kept on the 8 px grid; nodes without positions are laid out by flow', () => {
    const { program } = translateDecoded(byCase('add-two').vis[0], ctx());
    for (const n of program.diagram.nodes) {
      expect(n.x % 8, n.id).toBe(0);
      expect(n.y % 8, n.id).toBe(0);
    }
    const add = program.diagram.nodes.find((n) => n.kind === 'num.add')!;
    const a = program.diagram.nodes.find((n) => n.id === 'a')!;
    expect(add.x - a.x).toBe(112);
    const loose = translateDecoded(byCase('scale').vis[0], ctx()).program.diagram.nodes;
    const x = loose.find((n) => n.id === 'x')!;
    const y = loose.find((n) => n.id === 'y')!;
    expect(y.x).toBeGreaterThan(x.x);
  });

  it('structures keep every frame, the default frame, tunnels with indexing mode, shift registers and stop rule', () => {
    const forDoc = translateDecoded(byCase('for-index').vis[0], ctx()).program;
    const loop = forDoc.diagram.nodes.find((n) => n.kind === 'loop.for')!;
    expect(loop.config).toEqual({ tunnels: [{ id: 'x', dir: 'in', mode: 'index' }, { id: 'p', dir: 'out', mode: 'index' }], shifts: [{ id: 'm', type: F64 }] });
    expect(loop.w! % 8).toBe(0);
    const whileDoc = translateDecoded(byCase('while-count').vis[0], ctx()).program;
    expect(whileDoc.diagram.nodes.find((n) => n.kind === 'loop.while')!.config).toMatchObject({ stopWhen: 'true',
      tunnels: [{ id: 'lim', dir: 'in', mode: 'value' }, { id: 'li', dir: 'out', mode: 'last' }] });
    const caseDoc = translateDecoded(byCase('case-text').vis[0], ctx()).program;
    const cs = caseDoc.diagram.nodes.find((n) => n.kind === 'case')!;
    expect(cs.frames!.map((f) => ({ match: f.match, isDefault: f.isDefault }))).toEqual([
      { match: ['0'], isDefault: undefined }, { match: ['1..2'], isDefault: undefined }, { match: undefined, isDefault: true }]);
    const seq = translateDecoded(byCase('sequence').vis[0], ctx()).program.diagram.nodes.find((n) => n.kind === 'sequence')!;
    expect(seq.frames).toHaveLength(2);
  });

  it('a concatenating tunnel stays concatenating (LabFlow has the mode), with no warning', () => {
    const v = vi('Concat.vi', [ind('all', list(F64))], dia([{
      id: 'l', kind: 'structure', structure: 'for', tunnels: [{ id: 'c', dir: 'out', mode: 'concat' }],
      frames: [{ diagram: dia([k('one', list(F64), [1, 2])], [w('one/value', '@frame/tunnel:c')]) }],
    }, term('all')], [w('l/tunnel:c', 'all/value')]));
    const r = translateDecoded(v, ctx());
    const loop = nodes(r.program).find((n) => n.kind === 'loop.for')!;
    expect(loop.config['tunnels']).toEqual([{ id: 'c', dir: 'out', mode: 'concat' }]);
    expect(r.report.warnings.filter((m) => /tunnel/.test(m))).toEqual([]);
  });

  it('an unmapped function becomes a placeholder with its name and ports, and fails compile with the plain message', () => {
    const c = byCase('unmapped-function');
    const { program, report } = translateDecoded(c.vis[0], ctx());
    const ph = program.diagram.nodes.find((n) => n.kind === UNMAPPED_KIND)!;
    expect(ph.label).toBe('Wait Until Next ms Multiple');
    expect(ph.config).toMatchObject({ name: 'Wait Until Next ms Multiple', source: 'function',
      inputs: [{ id: 'in0', type: I32 }], outputs: [{ id: 'out0', type: I32 }] });
    expect(report.unmapped).toEqual([{ name: 'Wait Until Next ms Multiple', count: 1 }]);
    expect(report.fidelity).toBe('partial');
    const res = compile('/p/Paced Loop.lfp', (p) => (p === '/p/Paced Loop.lfp' ? program : undefined), fullRegistry());
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toMatchObject({ code: 'bad-config', nodeId: ph.id });
    expect(res.errors[0].message).toContain(untranslatedMessage('Wait Until Next ms Multiple'));
    expect(untranslatedMessage('X')).toBe('X was not translated. Rebuild it, or run this program through the LabVIEW bridge.');
    expect(listUntranslated(program)).toEqual([{ frame: '', nodeId: ph.id, name: 'Wait Until Next ms Multiple', message: untranslatedMessage('Wait Until Next ms Multiple') }]);
  });

  it('every placeholder is listed, even one fed by another placeholder', () => {
    const v = vi('Chain.vi', [ind('out', I32)], dia([fn('a', 'Mystery One', [], [I32]), fn('b', 'Mystery Two', [I32], [I32]), term('out')],
      [w('a/out:0', 'b/in:0'), w('b/out:0', 'out/value')]));
    const { program } = translateDecoded(v, ctx());
    const res = compile('/p/Chain.lfp', () => program, fullRegistry());
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.map((e) => e.message.replace(/^.*: bad settings: /, ''))).toEqual([untranslatedMessage('Mystery One'), untranslatedMessage('Mystery Two')]);
  });

  it('an event structure keeps its frames and event list on a placeholder', () => {
    const { program, report } = translateDecoded(byCase('event-structure').vis[0], ctx());
    const ev = program.diagram.nodes.find((n) => n.kind === UNMAPPED_KIND)!;
    expect(ev.config).toMatchObject({ name: 'Event Structure', source: 'structure', events: [['Stop: Value Change'], ['Timeout']],
      inputs: [{ id: 'tun:c', type: I32 }], outputs: [{ id: 'tun:n', type: I32 }] });
    expect(ev.frames).toHaveLength(2);
    expect(report.warnings).toContain('Event Structure: LabFlow has no event structure yet. Its frames and events are kept on a placeholder.');
  });

  it('a subVI call becomes sub when resolveSubVi finds it, else a placeholder', () => {
    const c = byCase('subvi');
    const t = translateCase(c, map);
    const main = t.programs.get(t.root)!;
    const subs = main.diagram.nodes.filter((n) => n.kind === 'sub');
    expect(subs.map((n) => n.config)).toEqual([{ path: 'Square.lfp' }, { path: 'Square.lfp' }]);
    expect(main.diagram.wires.some((x) => x.to.port === 'in:in')).toBe(true);
    const alone = translateDecoded(c.vis[0], ctx());
    const ph = alone.program.diagram.nodes.filter((n) => n.kind === UNMAPPED_KIND);
    expect(ph.map((n) => n.label)).toEqual(['Square.vi', 'Square.vi']);
    expect(alone.report.unmapped).toEqual([{ name: 'Square.vi', count: 2 }]);
  });

  it('a library call that is not in the map becomes a placeholder; one that is maps by name', () => {
    const v = vi('Lib.vi', [ind('r')], dia([subvi('x', 'Obscure Helper.vi', [], [F64], { viLibPath: 'somewhere/Obscure Helper.vi' }), term('r')],
      [w('x/out:0', 'r/value')]));
    const r = translateDecoded(v, ctx({ resolveSubVi: () => 'never-used.lfp' }));
    expect(r.program.diagram.nodes[0].kind).toBe(UNMAPPED_KIND);
    const mean = translateDecoded(byCase('library-call').vis[0], ctx()).program;
    expect(mean.diagram.nodes.some((n) => n.kind === 'arr.mean')).toBe(true);
  });

  it('a constant feeding a setting input moves into the node settings', () => {
    const doc = translateDecoded(byCase('match').vis[0], ctx()).program;
    const m = doc.diagram.nodes.find((n) => n.kind === 'str.match')!;
    expect(m.config).toEqual({ pattern: '[0-9]+' });
    expect(doc.diagram.nodes.some((n) => n.kind === 'const')).toBe(false);
  });

  it('a wire to a terminal LabFlow does not carry is dropped with a warning', () => {
    const v = vi('Drop.vi', [ctl('a'), ctl('b'), ind('lo')], dia([term('a'), term('b'), fn('mm', 'Max & Min', [F64, F64], [F64, F64]), term('lo')],
      [w('a/value', 'mm/in:0'), w('b/value', 'mm/in:1'), w('mm/out:1', 'lo/value')]));
    const r = translateDecoded(v, ctx());
    expect(r.report.warnings).toContain('A wire from Max & Min to "lo" was dropped: Max & Min: terminal "out:1" is not carried over.');
    expect(r.report.fidelity).toBe('partial');
  });

  it('translateVi refuses non-resource bytes and waits for the format profile', () => {
    expect(() => translateVi(new TextEncoder().encode('hello'), ctx())).toThrow(InteropError);
    const bytes = makeRsrc({ fileType: 'TEST', creator: 'TEST', blocks: [{ type: 'DATA', sections: [{ id: 0, data: new Uint8Array([1]) }] }] });
    expect(() => translateVi(bytes, ctx())).toThrow('Translating a VI is not available yet: its layout is pending licensed fixtures');
    // Final review I7: a decoder with no protection verdict ('unknown') is refused, not decoded.
    const unknown: InteropProfile = { ...EMPTY_PROFILE, decodeVi: () => byCase('add-two').vis[0] };
    expect(() => translateVi(bytes, { ...ctx(), profile: unknown })).toThrow('cannot tell whether this VI is password protected');
    const profile: InteropProfile = { ...unknown, protection: () => ({ status: 'unprotected' }) };
    expect(translateVi(bytes, { ...ctx(), profile }).program.name).toBe('Add Two');
    const locked: InteropProfile = { ...unknown, protection: () => ({ status: 'protected', flag: 'test' }) };
    expect(() => translateVi(bytes, { ...ctx(), profile: locked })).toThrow('password protected');
  });

  it('compares integers and text exactly and fractions within 1e-9 relative', () => {
    expect(valuesEqual(3, 3)).toBe(true);
    expect(valuesEqual(3, 4)).toBe(false);
    expect(valuesEqual(0.1 + 0.2, 0.3)).toBe(true);
    expect(valuesEqual(1.0000001, 1)).toBe(false);
    expect(valuesEqual('a', 'a')).toBe(true);
    expect(valuesEqual({ x: [1, 2.5] }, { x: [1, 2.5] })).toBe(true);
    expect(valuesEqual([1], [1, 2])).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { compile } from '../engine/compile';
import { ProgramBuilder, fakeRegistry } from '../engine/test-fixtures';
import type { NodeMeta } from '../shared/catalog';
import { applyPackCatalog, packMeta, packPorts, setPackPortsResolver } from './pack-catalog';

const F = { k: 'f64' } as const;
const meta = (kind: string, extra: Partial<NodeMeta> = {}): NodeMeta => ({
  kind, title: 'Gain', category: 'Math', aliases: ['gain'], glyph: 'G', effects: 'pure', doc: 'Multiplies (pack).', pack: 'acme',
  inputs: [{ id: 'x', label: 'x', type: F }], outputs: [{ id: 'y', label: 'y', type: F }],
  defaultPorts: { inputs: [{ id: 'x', label: 'x', type: F }], outputs: [{ id: 'y', label: 'y', type: F }] }, configSchema: {}, ...extra,
});

describe('pack catalog in main (I17)', () => {
  it('registers stand-ins so main compiles programs that use pack nodes, and replaces them on the next reload', () => {
    const reg = fakeRegistry();
    applyPackCatalog(reg, [meta('acme/gain'), meta('num.add', { pack: 'core' })], []);
    expect(reg.packOf('acme/gain')).toBe('acme');
    expect(packMeta('acme/gain')?.doc).toBe('Multiplies (pack).');
    const doc = new ProgramBuilder().control('a').node('g', 'acme/gain', { k: 2 }).indicator('out').wire('a.value', 'g.x').wire('g.y', 'out.value').doc;
    expect(compile('/p.lfp', () => doc, reg).ok).toBe(true);
    applyPackCatalog(reg, [], []);
    expect(reg.get('acme/gain')).toBeUndefined();
    expect(reg.get('num.add')).toBeDefined();
  });

  it('dynamic ports are asked from the engine once per config and then used by compile', async () => {
    const reg = fakeRegistry();
    applyPackCatalog(reg, [meta('acme/mux', { inputs: 'dynamic' })], []);
    let asked = 0;
    setPackPortsResolver(async (_k, cfg) => (asked++, { inputs: Array.from({ length: Number(cfg['n']) }, (_, i) => ({ id: `in${i}`, label: `in${i}`, type: F })), outputs: [] }));
    expect(await packPorts('acme/mux', { n: 3 })).toMatchObject({ inputs: [{ id: 'in0' }, { id: 'in1' }, { id: 'in2' }] });
    await packPorts('acme/mux', { n: 3 });
    expect(asked).toBe(1);
    const def = reg.get('acme/mux')!;
    expect((def.inputs as (c: unknown) => unknown[])({ n: 3 })).toHaveLength(3);
    expect(await packPorts('num.add', {})).toBeUndefined();
    setPackPortsResolver(null);
  });
});

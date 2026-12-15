import { describe as suite, expect, it } from 'vitest';
import { z } from 'zod';
import { NodeRegistry, type NodeDef } from '../engine/registry';
import { describe } from './catalog';

const add: NodeDef = {
  kind: 'num.add', title: 'Add', category: 'Math', aliases: ['+', 'plus'], glyph: '+',
  inputs: [{ id: 'a', label: 'a', type: { numeric: true } }, { id: 'b', label: 'b', type: { numeric: true } }],
  outputs: [{ id: 'value', label: 'a + b', type: { sameAs: 'a' } }],
  effects: 'pure', doc: 'Adds a and b.', evaluate: () => ({}),
};
const concat: NodeDef<{ count: number }> = {
  kind: 'str.concat', title: 'Join Text', category: 'Text', aliases: [], glyph: '++',
  inputs: (c) => Array.from({ length: c.count }, (_, i) => ({ id: `in${i}`, label: `text ${i}`, type: { k: 'string' } })),
  outputs: [{ id: 'value', label: 'text', type: { k: 'string' } }],
  config: z.object({ count: z.number().int().min(2).default(2) }),
  effects: 'pure', doc: 'Joins text.', evaluate: () => ({}),
};

suite('describe', () => {
  it('carries no functions and a JSON Schema for config', () => {
    const reg = new NodeRegistry();
    reg.register(add);
    reg.register(concat);
    const metas = describe(reg);
    expect(structuredClone(metas)).toEqual(metas);
    const c = metas.find((m) => m.kind === 'str.concat')!;
    expect(c.inputs).toBe('dynamic');
    expect(c.defaultPorts.inputs.map((p) => p.id)).toEqual(['in0', 'in1']);
    expect(c.configSchema).toMatchObject({ type: 'object', properties: { count: { type: 'integer', minimum: 2 } } });
    expect(metas[0]).toMatchObject({ kind: 'num.add', glyph: '+', pack: 'core', configSchema: {} });
  });
});

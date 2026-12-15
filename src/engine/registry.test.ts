import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeClock, realClock } from './clock';
import { NodeRegistry, portTypeLabel, renderNodeReference, resolvePorts, type NodeDef } from './registry';

const add: NodeDef = {
  kind: 'num.add', title: 'Add', category: 'Math', aliases: ['plus', '+'], glyph: '+',
  inputs: [
    { id: 'a', label: 'a', type: { numeric: true } },
    { id: 'b', label: 'b', type: { numeric: true } },
  ],
  outputs: [{ id: 'sum', label: 'a + b', type: { sameAs: 'a' } }],
  effects: 'pure',
  doc: 'Adds two numbers.',
  evaluate: (i) => ({ sum: (i.a as number) + (i.b as number) }),
};

const index: NodeDef = {
  kind: 'arr.index', title: 'Index List', category: 'Lists', aliases: [], glyph: '[i]',
  inputs: [
    { id: 'arr', label: 'list', type: { arrayOf: { any: true } } },
    { id: 'i', label: 'index', type: { k: 'i32' }, optional: true, default: 0 },
  ],
  outputs: [{ id: 'el', label: 'element', type: { elementOf: 'arr' } }],
  effects: 'pure',
  doc: 'Picks one element.',
  evaluate: () => ({}),
};

const f64 = { k: 'f64' } as const;
const i32 = { k: 'i32' } as const;
const list = (of: any) => ({ k: 'array', of }) as const;

describe('resolvePorts', () => {
  it('num.add (i32, f64) gives an f64 output', () => {
    const r = resolvePorts(add, {}, { a: i32, b: f64 });
    expect(r).toMatchObject({ outputs: [{ id: 'sum', type: f64 }] });
  });
  it('num.add (f64[], f64) gives f64[]', () => {
    const r = resolvePorts(add, {}, { a: list(f64), b: f64 });
    expect(r).toMatchObject({ outputs: [{ id: 'sum', type: list(f64) }] });
  });
  it('num.add (string, f64) is an error', () => {
    expect(resolvePorts(add, {}, { a: { k: 'string' }, b: f64 })).toEqual({ error: 'num.add: input a needs a number, got text' });
    expect(resolvePorts(add, {}, { a: f64, b: { k: 'string' } })).toEqual({ error: 'num.add: input b needs a number, got text' });
  });
  it('elementOf resolves from f64[] to f64', () => {
    const r = resolvePorts(index, {}, { arr: list(f64) });
    expect(r).toMatchObject({ inputs: [{ id: 'arr', type: list(f64) }, { id: 'i', type: i32, optional: true, default: 0 }],
      outputs: [{ id: 'el', type: f64 }] });
  });

  // Extra coverage beyond the brief.
  it('numeric accepts any-depth lists and keeps the integer kind when all inputs agree', () => {
    expect(resolvePorts(add, {}, { a: list(list(i32)), b: i32 })).toMatchObject({ outputs: [{ type: list(list(i32)) }] });
    expect(resolvePorts(add, {}, { a: list(f64), b: list(i32) })).toMatchObject({ outputs: [{ type: list(f64) }] });
  });
  it('lists of different depth do not mix', () => {
    expect(resolvePorts(add, {}, { a: list(list(f64)), b: list(f64) })).toEqual({ error: 'num.add: inputs a and b are lists of different depth' });
  });
  it('an unwired required input with no default is an error', () => {
    expect(resolvePorts(add, {}, { a: f64 })).toEqual({ error: 'num.add: input b needs a wire' });
  });
  it('an unwired any input takes its default type', () => {
    const def: NodeDef = { ...index, kind: 'x.any',
      inputs: [{ id: 'v', label: 'v', type: { any: true }, optional: true, default: 'hi' }],
      outputs: [{ id: 'o', label: 'o', type: { sameAs: 'v' } }] };
    expect(resolvePorts(def, {}, {})).toMatchObject({ outputs: [{ type: { k: 'string' } }] });
    const req: NodeDef = { ...def, inputs: [{ id: 'v', label: 'v', type: { any: true } }] };
    expect(resolvePorts(req, {}, {})).toEqual({ error: 'x.any: input v needs a wire' });
  });
  it('elementOf on a scalar is an error', () => {
    expect(resolvePorts(index, {}, { arr: f64 })).toEqual({ error: 'arr.index: input arr needs a list, got number' });
  });
  it('ports can depend on validated config', () => {
    const build: NodeDef<{ n: number }> = { ...index, kind: 'arr.build',
      config: z.object({ n: z.number().int().min(1).default(2) }),
      inputs: (c) => Array.from({ length: c.n }, (_, i) => ({ id: `e${i}`, label: `element ${i}`, type: f64 })),
      outputs: [{ id: 'out', label: 'list', type: { arrayOf: f64 } }] };
    const r = resolvePorts(build, {}, {});
    expect(r).toMatchObject({ inputs: [{ id: 'e0' }, { id: 'e1' }], outputs: [{ type: list(f64) }] });
    expect(resolvePorts(build, { n: 0 }, {})).toMatchObject({ error: expect.stringMatching(/^arr\.build: bad config: n/) });
  });
  it('shapeOf a non-numeric input follows that input\'s list depth', () => {
    const eq: NodeDef = { ...index, kind: 'x.eq',
      inputs: [{ id: 'a', label: 'a', type: { any: true } }, { id: 'b', label: 'b', type: { sameAs: 'a' } }],
      outputs: [{ id: 'value', label: 'result', type: { shapeOf: 'a', el: { k: 'bool' } } }] };
    expect(resolvePorts(eq, {}, { a: { k: 'string' }, b: { k: 'string' } })).toMatchObject({ outputs: [{ type: { k: 'bool' } }] });
    expect(resolvePorts(eq, {}, { a: list(list({ k: 'string' })), b: list(list({ k: 'string' })) }))
      .toMatchObject({ outputs: [{ type: list(list({ k: 'bool' })) }] });
  });
  it('shapeOf with keep keeps an i64 or complex join and makes everything else el', () => {
    const div: NodeDef = { ...add, kind: 'x.div',
      outputs: [{ id: 'value', label: 'result', type: { shapeOf: 'a', el: f64, keep: ['i64', 'c128'] } }] };
    expect(resolvePorts(div, {}, { a: list(i32), b: i32 })).toMatchObject({ outputs: [{ type: list(f64) }] });
    expect(resolvePorts(div, {}, { a: { k: 'i64' }, b: i32 })).toMatchObject({ outputs: [{ type: { k: 'i64' } }] });
    expect(resolvePorts(div, {}, { a: { k: 'c128' }, b: f64 })).toMatchObject({ outputs: [{ type: { k: 'c128' } }] });
  });
  it('labels port types in our own words', () => {
    expect(portTypeLabel({ numeric: true })).toBe('number or list of numbers');
    expect(portTypeLabel({ arrayOf: { any: true } })).toBe('list of anything');
    expect(portTypeLabel({ elementOf: 'arr' })).toBe('element of arr');
    expect(portTypeLabel({ sameAs: 'a' })).toBe('same as a');
    expect(portTypeLabel({ k: 'bool' })).toBe('true/false');
  });
});

describe('NodeRegistry', () => {
  it('registers, gets and lists, and refuses duplicate kinds', () => {
    const reg = new NodeRegistry();
    reg.register(add);
    reg.register(index);
    expect(reg.get('num.add')).toBe(add);
    expect(reg.get('nope')).toBeUndefined();
    expect(reg.list().map((d) => d.kind)).toEqual(['num.add', 'arr.index']);
    expect(() => reg.register(add)).toThrow('Node kind "num.add" is already registered.');
  });
  it('renders the node reference by category', () => {
    const reg = new NodeRegistry();
    reg.register(index);
    reg.register(add);
    const md = renderNodeReference(reg);
    expect(md.indexOf('## Math')).toBeLessThan(md.indexOf('## Lists'));
    expect(md).toContain('### Add (`num.add`)');
    expect(md).toContain('- a: number or list of numbers');
    expect(md).toContain('- index: integer (optional, default 0)');
    expect(md).toContain('Adds two numbers.');
  });
});

describe('clocks', () => {
  it('FakeClock.sleep resolves only after advance', async () => {
    const clock = new FakeClock();
    const ctrl = new AbortController();
    let done = false;
    const p = clock.sleep(50, ctrl.signal).then(() => { done = true; });
    await clock.advance(49);
    expect(done).toBe(false);
    await clock.advance(1);
    await p;
    expect(done).toBe(true);
    expect(clock.now()).toBe(50);
  });
  it('FakeClock fires timers in time order, including ones scheduled during advance', async () => {
    const clock = new FakeClock();
    const sig = new AbortController().signal;
    const order: string[] = [];
    void clock.sleep(30, sig).then(() => order.push('b@' + clock.now()));
    void clock.sleep(10, sig).then(async () => {
      order.push('a@' + clock.now());
      await clock.sleep(10, sig);
      order.push('c@' + clock.now());
    });
    await clock.advance(100);
    expect(order).toEqual(['a@10', 'c@20', 'b@30']);
  });
  it('sleeps reject when aborted', async () => {
    const clock = new FakeClock();
    const ctrl = new AbortController();
    const p = clock.sleep(1000, ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    const ctrl2 = new AbortController();
    const q = realClock.sleep(10_000, ctrl2.signal);
    const t0 = Date.now();
    ctrl2.abort();
    await expect(q).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t0).toBeLessThan(100);
    await expect(realClock.sleep(1, ctrl2.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('realClock sleeps for real', async () => {
    const t0 = realClock.now();
    await realClock.sleep(20, new AbortController().signal);
    expect(realClock.now() - t0).toBeGreaterThanOrEqual(15);
  });
});

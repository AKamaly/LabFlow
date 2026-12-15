// I1 of the final engine review: a widening wire the compiler accepts is converted at run time.
import { describe, expect, it } from 'vitest';
import type { DataType } from '../shared/types/datatype';
import { BOOL, compileDocs, diagram, frame, I32, item, konst, node, program, runDocs, STR, term, wire } from './structures/test-docs';

const P = '/t/conv.lfp';
const I64: DataType = { k: 'i64' };
const F64: DataType = { k: 'f64' };
const REC: DataType = { k: 'record', fields: [{ name: 'n', type: I64 }] };

describe('widening wires convert at run time (I1)', () => {
  it('an f64 constant into Variant Type runs and names the type', async () => {
    const doc = program('V', [item('kind', 'indicator', STR, '')], diagram([
      konst('x', F64, 1.5), node('t', 'var.typeOf'), term('kind'),
    ], [wire('x.value', 't.variant'), wire('t.kind', 'kind.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('kind')).toBe('f64');
  });

  it('Equal on an i64 and an i32 holding the same number is true', async () => {
    const doc = program('E', [item('eq', 'indicator', BOOL, false)], diagram([
      konst('a', I64, 5n), konst('b', I32, 5), node('e', 'cmp.eq'), term('eq'),
    ], [wire('a.value', 'e.a'), wire('b.value', 'e.b'), wire('e.value', 'eq.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('eq')).toBe(true);
  });

  it('Equal on two records with an i64 field runs (no BigInt serialize error)', async () => {
    const doc = program('R', [item('eq', 'indicator', BOOL, false)], diagram([
      konst('a', REC, { n: 7n }), konst('b', REC, { n: 7n }), node('e', 'cmp.eq'), term('eq'),
    ], [wire('a.value', 'e.a'), wire('b.value', 'e.b'), wire('e.value', 'eq.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('eq')).toBe(true);
  });

  it('Number to Text and Format Text take an i64 wire', async () => {
    const doc = program('T', [item('a', 'indicator', STR, ''), item('b', 'indicator', STR, '')], diagram([
      konst('x', I64, 12n), node('n', 'str.fromNumber'), node('f', 'str.format', { pattern: '%s|%d|%x' }), term('a'), term('b'),
    ], [wire('x.value', 'n.x'), wire('n.value', 'a.value'), wire('x.value', 'f.in0'), wire('x.value', 'f.in1'), wire('x.value', 'f.in2'),
      wire('f.value', 'b.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('a')).toBe('12');
    expect(io.indicator('b')).toBe('12|12|c');
  });

  it('an i32 wire into an i64 indicator and an i64 shift register delivers a bigint', async () => {
    const doc = program('S', [item('direct', 'indicator', I64, 0n), item('sr', 'indicator', I64, 0n)], diagram([
      konst('k', I32, 7), konst('n', I32, 1), konst('init', I64, 0n),
      node('L', 'loop.for', { shifts: [{ id: 's', type: I64 }] }, [frame('f0', diagram([konst('k2', I32, 9)], [wire('k2.value', '@out.sr:s')]))]),
      term('direct'), term('sr'),
    ], [wire('k.value', 'direct.value'), wire('n.value', 'L.count'), wire('init.value', 'L.sr:s'), wire('L.sr:s', 'sr.value')]));
    const c = compileDocs(P, { [P]: doc });
    expect(c.ok && c.coercions.length).toBeGreaterThanOrEqual(2);
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('direct')).toBe(7n);
    expect(io.indicator('sr')).toBe(9n);
  });

  it('a variant indicator gets a variant, not the raw value', async () => {
    const doc = program('VI', [item('v', 'indicator', { k: 'variant' }, undefined)], diagram([konst('x', I32, 3), term('v')],
      [wire('x.value', 'v.value')]));
    const { io } = await runDocs(P, { [P]: doc });
    expect(io.indicator('v')).toMatchObject({ type: { k: 'i32' }, value: 3 });
  });
});

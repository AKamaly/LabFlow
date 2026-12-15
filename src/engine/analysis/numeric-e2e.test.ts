// Numeric representations through the real compiler and scheduler: conversion nodes learn the wired kind,
// u64 and i64 stay exact through wires and math, and the new kinds coerce on delivery.
import { describe, expect, it } from 'vitest';
import type { DataType } from '../../shared/types/datatype';
import { compileDocs, diagram, errorsOf, F64, I32, item, konst, node, program, runDocs, term, wire } from '../structures/test-docs';

const P = '/t/num.lfp';
const T = (k: string) => ({ k }) as DataType;

describe('numeric representations in a compiled program', () => {
  it('To Byte saturates an f64 300 to 255 and wraps an i32 300 to 44', async () => {
    const doc = program('C', [item('fromF', 'indicator', T('u8'), 0), item('fromI', 'indicator', T('u8'), 0)], diagram([
      konst('f', F64, 300), konst('i', I32, 300), node('cf', 'conv.toU8'), node('ci', 'conv.toU8'), term('fromF'), term('fromI'),
    ], [wire('f.value', 'cf.x'), wire('i.value', 'ci.x'), wire('cf.value', 'fromF.value'), wire('ci.value', 'fromI.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('fromF')).toBe(255);
    expect(io.indicator('fromI')).toBe(44);
  });

  it('u64 arithmetic stays exact above 2^53 and i8 widens into an i16 indicator', async () => {
    const big = 2n ** 64n - 2n;
    const doc = program('U', [item('sum', 'indicator', T('u64'), 0n), item('small', 'indicator', T('i16'), 0)], diagram([
      konst('a', T('u64'), big), konst('b', T('u64'), 1n), node('add', 'num.add'), term('sum'),
      konst('s', T('i8'), -100), term('small'),
    ], [wire('a.value', 'add.a'), wire('b.value', 'add.b'), wire('add.value', 'sum.value'), wire('s.value', 'small.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('sum')).toBe(2n ** 64n - 1n);
    expect(io.indicator('small')).toBe(-100);
  });

  it('a u8 wire into a u64 input arrives as a bigint and an f32 into a complex single as { re, im }', async () => {
    const doc = program('W', [item('wide', 'indicator', T('u64'), 0n), item('cx', 'indicator', T('c64'), { re: 0, im: 0 })], diagram([
      konst('b', T('u8'), 200), term('wide'), konst('s', T('f32'), 1.5), term('cx'),
    ], [wire('b.value', 'wide.value'), wire('s.value', 'cx.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('wide')).toBe(200n);
    expect(io.indicator('cx')).toEqual({ re: 1.5, im: 0 });
  });

  it('an f64 cannot wire into an i8 indicator without a conversion node', async () => {
    const doc = program('X', [item('n', 'indicator', T('i8'), 0)], diagram([konst('f', F64, 1), term('n')], [wire('f.value', 'n.value')]));
    expect(errorsOf(compileDocs(P, { [P]: doc })).join('\n')).toMatch(/number/);
  });
});

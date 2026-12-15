// The analysis lane's nodes in compiled programs: the compiler gives Flatten To String and Type Cast the wired
// type, Set Waveform Attribute's value wire becomes a variant, and a formula with lists and loops runs.
import { describe, expect, it } from 'vitest';
import type { DataType } from '../../shared/types/datatype';
import { BOOL, compileDocs, diagram, errorsOf, F64, item, konst, list, node, program, runDocs, STR, term, wire } from '../structures/test-docs';

const P = '/t/an.lfp';
const T = (k: string) => ({ k }) as DataType;
const hex = (s: unknown) => [...String(s)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');

describe('analysis nodes in a compiled program', () => {
  it('Flatten To String learns the wired type: a u16 300 is 2 bytes, then unflattens back', async () => {
    const doc = program('F', [item('bytes', 'indicator', STR, ''), item('back', 'indicator', T('u16'), 0)], diagram([
      konst('n', T('u16'), 300), node('f', 'data.flatten'), node('u', 'data.unflatten', { type: { k: 'u16' } }), term('bytes'), term('back'),
    ], [wire('n.value', 'f.value'), wire('f.data', 'bytes.value'), wire('f.data', 'u.data'), wire('u.value', 'back.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(hex(io.indicator('bytes'))).toBe('012c');
    expect(io.indicator('back')).toBe(300);
  });

  it('Type Cast of an f32 constant to u32 gives its bit pattern', async () => {
    const doc = program('C', [item('bits', 'indicator', T('u32'), 0)], diagram([
      konst('x', T('f32'), 1), node('c', 'data.typeCast', { type: { k: 'u32' } }), term('bits'),
    ], [wire('x.value', 'c.x'), wire('c.value', 'bits.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('bits')).toBe(1065353216);
  });

  it('flattening a waveform is refused when compiling, with the reason', () => {
    const doc = program('W', [item('bytes', 'indicator', STR, '')], diagram([
      node('b', 'wfm.build'), node('f', 'data.flatten'), term('bytes'),
    ], [wire('b.waveform', 'f.value'), wire('f.data', 'bytes.value')]));
    expect(errorsOf(compileDocs(P, { [P]: doc })).join('\n')).toMatch(/waveform has no flattened form/);
  });

  it('a text wired to Set Waveform Attribute comes back from Get Waveform Attribute', async () => {
    const doc = program('A', [item('unit', 'indicator', STR, ''), item('found', 'indicator', BOOL, false)], diagram([
      konst('y', list(F64), [1, 2, 3]), konst('dt', F64, 0.5), node('b', 'wfm.build'),
      konst('name', STR, 'unit'), konst('val', STR, 'V'), node('s', 'wfm.setAttr'),
      node('g', 'wfm.getAttr', { type: { k: 'string' } }), term('unit'), term('found'),
    ], [wire('y.value', 'b.y'), wire('dt.value', 'b.dt'), wire('b.waveform', 's.waveform'), wire('name.value', 's.name'), wire('val.value', 's.value'),
      wire('s.waveform', 'g.waveform'), wire('name.value', 'g.name'), wire('g.value', 'unit.value'), wire('g.found', 'found.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('unit')).toBe('V');
    expect(io.indicator('found')).toBe(true);
  });

  it('a formula with a loop builds a list output from a list input', async () => {
    const text = 'local i\nfor (i = 0; i < len(x); i++) {\n  if (x[i] > 0) y[i] = sqrt(x[i]); else y[i] = 0\n}';
    const doc = program('L', [item('y', 'indicator', list(F64), [])], diagram([
      konst('x', list(F64), [4, -1, 9]), node('f', 'math.formula', { text }), term('y'),
    ], [wire('x.value', 'f.x'), wire('f.y', 'y.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('y')).toEqual([2, 0, 3]);
  });

  it('Inverse FFT of FFT (Complex) in a program gives the samples back', async () => {
    const doc = program('I', [item('x', 'indicator', list(F64), [])], diagram([
      konst('s', list(F64), [1, 2, 3, 4, 5]), node('f', 'sig.fftComplex'), node('i', 'sig.ifft'), term('x'),
    ], [wire('s.value', 'f.x'), wire('f.spectrum', 'i.spectrum'), wire('i.x', 'x.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    (io.indicator('x') as number[]).forEach((v, k) => expect(v).toBeCloseTo(k + 1, 12));
  });
});

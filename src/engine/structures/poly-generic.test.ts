import { describe, expect, it } from 'vitest';
import { parsePoly, serializePoly, type PolyDoc } from '../../shared/model/poly';
import { parseProgram, serializeProgram } from '../../shared/model/schema';
import type { DataType } from '../../shared/types/datatype';
import { compileDocs, diagram, errorsOf, F64, I32, item, konst, node, program, runDocs, STR, term, wire } from './test-docs';

// ---- Polymorphic programs ------------------------------------------------------------------

/** "Describe <T>": input x of type T, output text naming the instance. */
const describeOf = (name: string, t: DataType, value: unknown) => program(name, [item('x', 'control', t, value), item('what', 'indicator', STR, '')],
  diagram([konst('k', STR, name), term('what')], [wire('k.value', 'what.value')]), { inputs: ['x'], outputs: ['what'] });

const poly: PolyDoc = { format: 'labflow.poly', version: 1, name: 'Describe', description: '',
  instances: [{ path: 'describe-f64.lfp', label: 'Number' }, { path: 'describe-i32.lfp', label: 'Integer' }, { path: 'describe-str.lfp', label: 'Text' }] };

const files = (caller: ReturnType<typeof program>) => ({
  '/p/main.lfp': caller,
  '/p/lib/describe.lfpoly': parsePoly(serializePoly(poly)).ok ? poly : undefined,
  '/p/lib/describe-f64.lfp': describeOf('describe f64', F64, 0),
  '/p/lib/describe-i32.lfp': describeOf('describe i32', I32, 0),
  '/p/lib/describe-str.lfp': describeOf('describe str', STR, ''),
});

const caller = (t: DataType, v: unknown, instance?: string) => program('main', [item('what', 'indicator', STR, '')], diagram([
  konst('v', t, v), node('call', 'poly', instance ? { path: 'lib/describe.lfpoly', instance } : { path: 'lib/describe.lfpoly' }), term('what'),
], [wire('v.value', 'call.in:0'), wire('call.out:0', 'what.value')]));

describe('polymorphic programs', () => {
  it('calling with i32 picks the i32 instance', async () => {
    const { result, io } = await runDocs('/p/main.lfp', files(caller(I32, 7)));
    expect(result.status).toBe('ok');
    expect(io.indicator('what')).toBe('describe i32');
  });

  it('picks by wired type, or the instance chosen on the node', async () => {
    expect((await runDocs('/p/main.lfp', files(caller(F64, 1.5)))).io.indicator('what')).toBe('describe f64');
    expect((await runDocs('/p/main.lfp', files(caller(STR, 'a')))).io.indicator('what')).toBe('describe str');
    expect((await runDocs('/p/main.lfp', files(caller({ k: 'u8' }, 3)))).io.indicator('what')).toBe('describe f64');   // first that widens
    expect((await runDocs('/p/main.lfp', files(caller(I32, 7, 'Number')))).io.indicator('what')).toBe('describe f64');
  });

  it('reports a type no instance takes, and an unknown pick', () => {
    expect(errorsOf(compileDocs('/p/main.lfp', files(caller({ k: 'bool' }, true)))))
      .toEqual(['Describe: no instance accepts these inputs (0: true/false). Pick an instance on the node, or change the wires.']);
    expect(errorsOf(compileDocs('/p/main.lfp', files(caller(I32, 1, 'Complex')))))
      .toEqual(['Describe: there is no instance named "Complex". It has "Number", "Integer", "Text".']);
  });

  it('round-trips the .lfpoly file and refuses a broken one', () => {
    expect(parsePoly(serializePoly(poly))).toEqual({ ok: true, doc: poly });
    expect(parsePoly('{"format":"labflow.poly","version":1,"name":"x","instances":[]}').ok).toBe(false);
    expect(parsePoly('{"format":"labflow.poly","version":3}')).toEqual({ ok: false,
      error: 'This polymorphic program was saved by a newer LabFlow (format 3). Update LabFlow to open it.' });
  });
});

// ---- Type-generic subprograms -----------------------------------------------------------------

const ANY = { any: true };
/** swap(a, b) = (b, a) on any type. */
const swap = program('Swap', [item('a', 'control', F64, 0, ANY), item('b', 'control', F64, 0, ANY),
  item('x', 'indicator', F64, 0, ANY), item('y', 'indicator', F64, 0, ANY)],
diagram([term('a'), term('b'), term('x'), term('y')], [wire('a.value', 'y.value'), wire('b.value', 'x.value')]),
{ inputs: ['a', 'b'], outputs: ['x', 'y'] }, { generic: true });

/** twice(v) = v + v: needs numbers. */
const twice = program('Twice', [item('v', 'control', F64, 0, ANY), item('r', 'indicator', F64, 0, ANY)],
  diagram([term('v'), node('add', 'num.add', {}, undefined, 100, 0), term('r')], [wire('v.value', 'add.a'), wire('v.value', 'add.b'), wire('add.value', 'r.value')]),
  { inputs: ['v'], outputs: ['r'] }, { generic: true });

const REC: DataType = { k: 'record', fields: [{ name: 'id', type: I32 }, { name: 'tag', type: STR }] };

describe('type-generic subprograms', () => {
  it('a generic swap works on text and on records', async () => {
    const main = program('main', [item('s1', 'indicator', STR, ''), item('s2', 'indicator', STR, ''), item('r1', 'indicator', REC, {}),
      item('r2', 'indicator', REC, {})], diagram([
      konst('ta', STR, 'left'), konst('tb', STR, 'right'), node('sw1', 'sub', { path: 'swap.lfp' }),
      konst('ra', REC, { id: 1, tag: 'a' }), konst('rb', REC, { id: 2, tag: 'b' }), node('sw2', 'sub', { path: 'swap.lfp' }),
      term('s1'), term('s2'), term('r1'), term('r2'),
    ], [
      wire('ta.value', 'sw1.in:a'), wire('tb.value', 'sw1.in:b'), wire('sw1.out:x', 's1.value'), wire('sw1.out:y', 's2.value'),
      wire('ra.value', 'sw2.in:a'), wire('rb.value', 'sw2.in:b'), wire('sw2.out:x', 'r1.value'), wire('sw2.out:y', 'r2.value'),
    ]));
    const docs = { '/g/main.lfp': main, '/g/swap.lfp': swap };
    const c = compileDocs('/g/main.lfp', docs);
    expect(errorsOf(c)).toEqual([]);
    const { result, io } = await runDocs('/g/main.lfp', docs);
    expect(result.status).toBe('ok');
    expect([io.indicator('s1'), io.indicator('s2')]).toEqual(['right', 'left']);
    expect([io.indicator('r1'), io.indicator('r2')]).toEqual([{ id: 2, tag: 'b' }, { id: 1, tag: 'a' }]);
  });

  it('a generic output is typed from the wire inside, so a mismatch at the caller is caught', () => {
    const main = program('main', [item('n', 'indicator', F64, 0)], diagram([
      konst('t', STR, 'x'), node('sw', 'sub', { path: 'swap.lfp' }), term('n'),
    ], [wire('t.value', 'sw.in:a'), wire('t.value', 'sw.in:b'), wire('sw.out:x', 'n.value')]));
    expect(errorsOf(compileDocs('/g/main.lfp', { '/g/main.lfp': main, '/g/swap.lfp': swap })))
      .toEqual(['n: input n needs a number, but the wire brings text.']);
  });

  it('a generic body that needs numbers, called with text, names the inner node', async () => {
    const main = (t: DataType, v: unknown) => program('main', [item('r', 'indicator', t, v)], diagram([
      konst('v', t, v), node('tw', 'sub', { path: 'twice.lfp' }), term('r'),
    ], [wire('v.value', 'tw.in:v'), wire('tw.out:r', 'r.value')]));
    const docs = (t: DataType, v: unknown) => ({ '/g/main.lfp': main(t, v), '/g/twice.lfp': twice });
    const errs = errorsOf(compileDocs('/g/main.lfp', docs(STR, 'abc')));
    expect(errs).toHaveLength(1);
    expect(errs[0]).toBe('Twice: with v as text it does not work: Add: input a needs a number, but the wire brings text (node add in Twice).');
    expect((await runDocs('/g/main.lfp', docs(I32, 21))).io.indicator('r')).toBe(42);
    expect((await runDocs('/g/main.lfp', docs(F64, 1.25))).io.indicator('r')).toBe(2.5);
  });

  it('saves and reads the generic flag', () => {
    const back = parseProgram(serializeProgram(swap));
    expect(back.ok && back.doc.generic).toBe(true);
    expect(serializeProgram({ ...swap, generic: undefined })).not.toContain('generic');
  });
});

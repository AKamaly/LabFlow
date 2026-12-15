// I8 (every integer kind selects a Case) and Minor 9 (one case matcher for the compiler and packed libraries).
import { describe, expect, it } from 'vitest';
import type { DataType } from '../shared/types/datatype';
import { caseMatchers } from './case-match';
import { buildMatchers } from './packlib';
import { diagram, errorsOf, compileDocs, item, konst, node, program, runDocs, STR, term, wire } from './structures/test-docs';

const P = '/t/case.lfp';

function caseDoc(sel: DataType, value: unknown): ReturnType<typeof program> {
  const out = (id: string, text: string) => ({ id, diagram: diagram([konst('t', STR, text)], [wire('t.value', '@out.tun:o')]) });
  return program('C', [item('which', 'indicator', STR, '')], diagram([
    konst('s', sel, value),
    node('c', 'case', { tunnels: [{ id: 'o', dir: 'out' }] }, [
      { ...out('f0', 'one'), match: ['1'] },
      { ...out('f1', 'range'), match: ['2..5, 200'] },
      { ...out('f2', 'neg'), match: ['..-1'] },
      { ...out('f3', 'huge'), match: ['1152921504606846976..'] },
      { ...out('f4', 'other'), isDefault: true },
    ]),
    term('which'),
  ], [wire('s.value', 'c.select'), wire('c.tun:o', 'which.value')]));
}

describe('Case selectors of every integer kind (I8)', () => {
  const cases: [DataType, unknown, string][] = [
    [{ k: 'u8' }, 200, 'range'], [{ k: 'u8' }, 1, 'one'], [{ k: 'u16' }, 4, 'range'], [{ k: 'i16' }, -3, 'neg'],
    [{ k: 'i32' }, 9, 'other'], [{ k: 'u32' }, 3, 'range'],
    [{ k: 'i64' }, 1n, 'one'], [{ k: 'i64' }, 2n ** 60n + 1n, 'huge'], [{ k: 'i64' }, -7n, 'neg'], [{ k: 'i64' }, 6n, 'other'],
  ];
  for (const [sel, value, frame] of cases) {
    it(`${sel.k} ${String(value)} picks ${frame}`, async () => {
      const doc = caseDoc(sel, value);
      expect(errorsOf(compileDocs(P, { [P]: doc }))).toEqual([]);
      const { result, io } = await runDocs(P, { [P]: doc });
      expect(result.status).toBe('ok');
      expect(io.indicator('which')).toBe(frame);
    });
  }

  it('a float selector is still refused with the plain message', () => {
    expect(errorsOf(compileDocs(P, { [P]: caseDoc({ k: 'f64' }, 1.5) }))[0])
      .toBe('Case: the selector needs true/false, an integer, text, a choice or an error, but the wire brings a number.');
  });

  it('a packed library rebuilds the same matchers as the compiler, bigint included', () => {
    const sel: DataType = { k: 'i64' };
    const frames = [['1'], ['2..5, 200'], ['1152921504606846976..']];
    const packed = buildMatchers({ sel, frames });
    const direct = caseMatchers(sel, frames.map((match, i) => ({ id: `f${i}`, match })));
    if (!direct.ok) throw new Error(direct.error);
    for (const v of [1n, 3n, 200n, 2n ** 61n, 7n]) expect(packed.map((m) => m(v))).toEqual(direct.matchers.map((m) => m(v)));
    expect(packed.map((m) => m(2n ** 61n))).toEqual([false, false, true]);
  });
});

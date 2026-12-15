// I12: the compiler's program key is what compileErrorsFor matches (path, or untitled:<docId>).
import { describe, expect, it } from 'vitest';
import { ProgramBuilder, fakeRegistry } from '../../engine/test-fixtures';
import { compileSummary, docKey, makeDocResolver } from '../../main/run-docs';
import { compileErrorsFor } from './compile';

const F = { k: 'f64' } as const;

function adder() {
  return new ProgramBuilder('Adder').control('a', F, 2).control('b', F, 3).indicator('sum')
    .node('add', 'num.add').wire('a.value', 'add.a').wire('b.value', 'add.b').wire('add.result', 'sum.value').doc;
}

describe('compileErrorsFor', () => {
  it('a compile error carries the program key that compileErrorsFor matches', () => {
    const doc = adder();
    doc.diagram.wires = doc.diagram.wires.filter((w) => w.to.port !== 'b');
    const root = docKey('d7', null);
    const r = compileSummary(root, makeDocResolver(new Map([[root, doc]])), fakeRegistry());
    expect(r.ok).toBe(false);
    const own = compileErrorsFor(r, 'd7', null, doc.id).errors;
    expect(own.length).toBeGreaterThan(0);
    expect(own[0]).toMatchObject({ program: 'untitled:d7', code: 'unwired-required', nodeId: 'add' });
    const saved = compileSummary('/q/a.lfp', makeDocResolver(new Map([['/q/a.lfp', doc]])), fakeRegistry());
    expect(compileErrorsFor(saved, 'd7', '/q/a.lfp').errors[0]).toMatchObject({ program: '/q/a.lfp' });
  });

});

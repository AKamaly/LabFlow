import { describe, expect, it } from 'vitest';
import { ProgramBuilder, fakeRegistry } from '../engine/test-fixtures';
import type { ProgramDoc } from '../shared/model/types';
import { collectRunDocs, compileSummary, docKey, makeDocResolver } from './run-docs';

const F = { k: 'f64' } as const;

function adder(): ProgramDoc {
  return new ProgramBuilder('Adder').control('a', F, 2).control('b', F, 3).indicator('sum')
    .node('add', 'num.add').wire('a.value', 'add.a').wire('b.value', 'add.b').wire('add.result', 'sum.value')
    .connector(['a', 'b'], ['sum']).doc;
}

describe('run docs (I12)', () => {
  it('keys a saved doc by its path and an unsaved doc as untitled:<docId>', () => {
    expect(docKey('d1', '/x/a.lfp')).toBe('/x/a.lfp');
    expect(docKey('d1', null)).toBe('untitled:d1');
  });

  it('compiles a good program into a summary with no graph, so it crosses IPC', () => {
    const r = compileSummary('/p/adder.lfp', makeDocResolver(new Map([['/p/adder.lfp', adder()]])), fakeRegistry());
    expect(r).toEqual({ ok: true, graph: null, coercions: [] });
    expect(() => structuredClone(r)).not.toThrow();
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it('a label panel item compiles: its terminal is ignored', () => {
    const p = new ProgramBuilder('L').control('a', F, 1).indicator('out').wire('a.value', 'out.value');
    p.doc.panel.items.push({ id: 'cap', kind: 'label', role: 'indicator', label: 'Caption', showLabel: true, x: 0, y: 0, w: 120, h: 24,
      type: { k: 'void' }, value: null, props: {} });
    p.node('cap', 'terminal', { item: 'cap' });
    const r = compileSummary('/l.lfp', makeDocResolver(new Map([['/l.lfp', p.doc]])), fakeRegistry());
    expect(r.ok).toBe(true);
  });

  it('collects the root and every reachable subprogram, from open docs first and then disk', () => {
    const top = new ProgramBuilder('Top').indicator('out')
      .struct('L', 'loop.for', { tunnels: [], shifts: [] }, [(f) => f.node('s2', 'sub', { path: 'lib/adder.lfp' })])
      .node('s1', 'sub', { path: 'lib/adder.lfp' }).wire('s1.out:sum', 'out.value').doc;
    const read: string[] = [];
    const resolve = makeDocResolver(new Map([['/w/top.lfp', top]]), (p) => {
      read.push(p);
      return p === '/w/lib/adder.lfp' ? adder() : undefined;
    });
    const docs = collectRunDocs('/w/top.lfp', resolve);
    expect(Object.keys(docs).sort()).toEqual(['/w/lib/adder.lfp', '/w/top.lfp']);
    expect(read).toEqual(['/w/lib/adder.lfp']);   // read once, then cached
  });
});

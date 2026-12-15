import { describe, expect, it } from 'vitest';
import { compile, type CompileError } from './compile';
import { execGraph } from './exec';
import type { ProgramDoc } from '../shared/model/types';
import { F64, I32, STR, BOOL, ProgramBuilder, fakeRegistry } from './test-fixtures';

const reg = fakeRegistry();
const ROOT = '/p/a.lfp';

function errorsOf(doc: ProgramDoc, docs: Record<string, ProgramDoc> = {}): CompileError[] {
  const r = compile(ROOT, (p) => (p === ROOT ? doc : docs[p]), reg);
  return r.ok ? [] : r.errors;
}

function twoControlsIntoAdd(): ProgramDoc {
  return new ProgramBuilder('A')
    .control('a', F64, 2).control('b', F64, 3).node('add', 'num.add').indicator('sum')
    .wire('a.value', 'add.a', 'w1').wire('b.value', 'add.b', 'w2').wire('add.result', 'sum.value', 'w3').doc;
}

describe('compile', () => {
  it('compiles a valid program', () => {
    const r = compile(ROOT, () => twoControlsIntoAdd(), reg);
    expect(r.ok).toBe(true);
    expect(r.coercions).toEqual([]);
  });

  it('unknown-node', () => {
    const doc = new ProgramBuilder().node('n1', 'nope.thing').doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'unknown-node', nodeId: 'n1', program: ROOT, frame: '' });
    expect(errorsOf(doc)[0].message).toBe('This diagram uses a node kind "nope.thing" that LabFlow does not know.');
  });

  it('unwired-required', () => {
    const doc = new ProgramBuilder().control('a').node('add', 'num.add').wire('a.value', 'add.a').doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'unwired-required', nodeId: 'add', message: 'Add: input b needs a wire.' });
  });

  it('type-mismatch names the title and the port label', () => {
    const doc = new ProgramBuilder().const('c', STR, 'hi').control('a').node('add', 'num.add')
      .wire('a.value', 'add.a').wire('c.value', 'add.b', 'wb').doc;
    expect(errorsOf(doc)[0]).toMatchObject({
      code: 'type-mismatch', wireId: 'wb', nodeId: 'add', message: 'Add: input b needs a number, but the wire brings text.',
    });
  });

  it('type-mismatch on a fixed-type port', () => {
    const doc = new ProgramBuilder().const('c', BOOL, true).const('d', F64, 1).node('ge', 'cmp.ge')
      .wire('c.value', 'ge.x', 'wx').wire('d.value', 'ge.y').doc;
    expect(errorsOf(doc)[0]).toMatchObject({
      code: 'type-mismatch', wireId: 'wx', message: 'Greater or Equal: input x needs a number, but the wire brings a true/false value.',
    });
  });

  it('multiple-sources', () => {
    const doc = new ProgramBuilder().control('a').control('b').node('add', 'num.add')
      .wire('a.value', 'add.a').wire('b.value', 'add.a', 'w2').wire('b.value', 'add.b').doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'multiple-sources', wireId: 'w2', nodeId: 'add' });
  });

  it('cycle', () => {
    const doc = new ProgramBuilder().control('a').node('n1', 'num.add').node('n2', 'num.add')
      .wire('a.value', 'n1.b').wire('a.value', 'n2.b').wire('n1.result', 'n2.a').wire('n2.result', 'n1.a').doc;
    const e = errorsOf(doc).find((x) => x.code === 'cycle');
    expect(e).toMatchObject({ code: 'cycle', nodeId: 'n1' });
    expect(e!.message).toContain('Add (n1)');
  });

  it('missing-subprogram', () => {
    const doc = new ProgramBuilder().node('s', 'sub', { path: 'child.lfp' }).doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'missing-subprogram', nodeId: 's' });
    expect(errorsOf(doc)[0].message).toContain('/p/child.lfp');
  });

  it('detects a -> b -> a subprogram recursion', () => {
    const a = new ProgramBuilder('a').node('s', 'sub', { path: 'b.lfp' }).doc;
    const b = new ProgramBuilder('b').node('s', 'sub', { path: './a.lfp' }).doc;
    const errs = errorsOf(a, { '/p/b.lfp': b });
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatchObject({ code: 'recursive-subprogram', program: '/p/b.lfp', nodeId: 's' });
  });

  it('case-output-unwired', () => {
    const doc = new ProgramBuilder().control('sel', BOOL, true).indicator('out')
      .struct('c', 'case', { tunnels: [{ id: 'o', dir: 'out', mode: 'value' }] }, [
        (f) => f.const('k', F64, 1).wire('k.value', '@out.tun:o'),
        () => {},
      ], [{ match: ['true'] }, { match: ['false'] }])
      .wire('sel.value', 'c.select').wire('c.tun:o', 'out.value').doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'case-output-unwired', nodeId: 'c', frame: 'c/f1' });
  });

  it('case-no-default', () => {
    const doc = new ProgramBuilder().control('sel', I32, 1)
      .struct('c', 'case', {}, [() => {}, () => {}], [{ match: ['1'] }, { match: ['2..5'] }])
      .wire('sel.value', 'c.select').doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'case-no-default', nodeId: 'c' });
  });

  it('an enum case that covers every item needs no default', () => {
    const E = { k: 'enum', items: ['low', 'high'] } as const;
    const doc = new ProgramBuilder().control('sel', { k: 'enum', items: [...E.items] }, 0)
      .struct('c', 'case', {}, [() => {}, () => {}], [{ match: ['low'] }, { match: ['high'] }])
      .wire('sel.value', 'c.select').doc;
    expect(errorsOf(doc)).toEqual([]);
  });

  it('bad-config', () => {
    const doc = new ProgramBuilder().node('c', 'const', { type: { k: 'nope' }, value: 1 }).doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'bad-config', nodeId: 'c' });
  });

  it('missing-terminal', () => {
    const doc = new ProgramBuilder().node('t', 'terminal', { item: 'ghost' }).doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'missing-terminal', nodeId: 't' });
  });

  it('orders independent pure nodes by y, x, id', () => {
    const doc = new ProgramBuilder()
      .const('k', F64, 1, 0, 0)
      .node('n3', 'num.inc', {}, 10, 50).node('n1', 'num.inc', {}, 50, 20).node('n2', 'num.inc', {}, 20, 20)
      .node('n0', 'num.inc', {}, 20, 20)
      .wire('k.value', 'n0.x').wire('k.value', 'n1.x').wire('k.value', 'n2.x').wire('k.value', 'n3.x').doc;
    const r = compile(ROOT, () => doc, reg);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const order = execGraph(r.graph).programs.get(ROOT)!.top.nodes.map((n) => n.id);
    expect(order).toEqual(['k', 'n0', 'n2', 'n1', 'n3']);
  });

  it('records a coercion for i32 -> f64 wires', () => {
    const doc = new ProgramBuilder().control('a', I32, 1).const('b', F64, 2).node('ge', 'cmp.ge')
      .wire('a.value', 'ge.x', 'wi').wire('b.value', 'ge.y').doc;
    const r = compile(ROOT, () => doc, reg);
    expect(r.ok).toBe(true);
    expect(r.coercions).toEqual([{ program: ROOT, frame: '', wireId: 'wi' }]);
  });

  it('type change after wiring breaks the wire', () => {   // Review Focus #4
    const doc = twoControlsIntoAdd();
    doc.panel.items[0].type = { k: 'string' };
    const r = compile('/p/a.lfp', () => doc, reg);
    expect(r.ok).toBe(false);
    expect((r as any).errors[0]).toMatchObject({ code: 'type-mismatch', wireId: 'w1' });
  });

  it('an unwired while stop is a compile error', () => {
    const doc = new ProgramBuilder().struct('w', 'loop.while', {}, [() => {}]).doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'unwired-required', nodeId: 'w' });
  });

  it('a case selector must be bool, integer, text or a choice', () => {
    const doc = new ProgramBuilder().control('sel', F64, 1)
      .struct('c', 'case', {}, [() => {}], [{ isDefault: true }]).wire('sel.value', 'c.select', 'ws').doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'type-mismatch', wireId: 'ws' });
  });

  it('checks wires inside frames with the frame path', () => {
    const doc = new ProgramBuilder().const('n', F64, 3)
      .struct('L', 'loop.for', {}, [(f) => f.const('s', STR, 'x').node('add', 'num.add').wire('s.value', 'add.a', 'wi').wire('@in.i', 'add.b')])
      .wire('n.value', 'L.count').doc;
    expect(errorsOf(doc)[0]).toMatchObject({ code: 'type-mismatch', frame: 'L/f0', wireId: 'wi' });
  });

  it('compiles 1,000 chained nodes in under 200 ms', () => {
    const b = new ProgramBuilder().control('x');
    let prev = 'x.value';
    for (let i = 0; i < 1000; i++) {
      b.node(`n${i}`, 'num.inc', {}, i * 10, 0).wire(prev, `n${i}.x`);
      prev = `n${i}.result`;
    }
    b.indicator('y').wire(prev, 'y.value');
    const t0 = performance.now();
    const r = compile(ROOT, () => b.doc, reg);
    const ms = performance.now() - t0;
    expect(r.ok).toBe(true);
    expect(ms).toBeLessThan(200);
  });
});

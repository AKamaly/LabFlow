import { describe, expect, it } from 'vitest';
import type { DataType } from '../../shared/types/datatype';
import { inplaceCopies } from './inplace';
import { compileDocs, diagram, errorsOf, F64, frame, I32, item, konst, list, node, program, runDocs, STR, term, wire } from './test-docs';

const P = '/t/inplace.lfp';
const REC: DataType = { k: 'record', fields: [{ name: 'name', type: STR }, { name: 'volts', type: F64 }] };

describe('inplace', () => {
  it('in-place on index 3 changes only that element, and the input list is not changed', async () => {
    const original = [0, 1, 2, 3, 4, 5];
    const doc = program('Idx', [item('xs', 'control', list(F64), original), item('out', 'indicator', list(F64), [])], diagram([
      konst('i', I32, 3), konst('k', F64, 100),
      node('ip', 'inplace', { pairs: [{ id: 'a', kind: 'index' }] }, [frame('f0', diagram([node('add', 'num.add')], [
        wire('@in.pair:a', 'add.a'), wire('@in.tun:k', 'add.b'), wire('add.value', '@out.pair:a'),
      ]))]),
      term('xs'), term('out'),
    ], [wire('xs.value', 'ip.pair:a'), wire('i.value', 'ip.index:a'), wire('ip.pair:a', 'out.value'), wire('k.value', 'ip.tun:k')]));
    doc.diagram.nodes.find((n) => n.id === 'ip')!.config.tunnels = [{ id: 'k', dir: 'in' }];
    const { result, io } = await runDocs(P, { [P]: doc }, { controls: { xs: original } });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual([0, 1, 2, 103, 4, 5]);
    expect(original).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('an index outside the list changes nothing', async () => {
    const doc = program('Out', [item('out', 'indicator', list(F64), [])], diagram([
      konst('xs', list(F64), [1, 2]), konst('i', I32, 7),
      node('ip', 'inplace', { pairs: [{ id: 'a', kind: 'index' }] }, [frame('f0', diagram([node('neg', 'num.neg')], [
        wire('@in.pair:a', 'neg.x'), wire('neg.value', '@out.pair:a'),
      ]))]),
      term('out'),
    ], [wire('xs.value', 'ip.pair:a'), wire('i.value', 'ip.index:a'), wire('ip.pair:a', 'out.value')]));
    const { io } = await runDocs(P, { [P]: doc });
    expect(io.indicator('out')).toEqual([1, 2]);
  });

  it('edits a record field and a variant attribute', async () => {
    const doc = program('Rec', [item('r', 'control', REC, { name: 'dmm', volts: 3.3 }), item('out', 'indicator', REC, {}),
      item('gain', 'indicator', F64, 0)], diagram([
      konst('two', F64, 2), konst('seed', F64, 0),
      node('ip', 'inplace', { pairs: [{ id: 'v', kind: 'field', name: 'volts' }] }, [frame('f0', diagram([node('mul', 'num.mul'), konst('k', F64, 2)], [
        wire('@in.pair:v', 'mul.a'), wire('k.value', 'mul.b'), wire('mul.value', '@out.pair:v'),
      ]))]),
      node('tv', 'var.to'), node('set', 'var.setAttr'), konst('nm', STR, 'gain'),
      node('ia', 'inplace', { pairs: [{ id: 'g', kind: 'attr', name: 'gain', type: F64 }] }, [frame('f0', diagram([node('add', 'num.add'), konst('k', F64, 0.5)], [
        wire('@in.pair:g', 'add.a'), wire('k.value', 'add.b'), wire('add.value', '@out.pair:g'),
      ]))]),
      node('get', 'var.getAttr', { type: F64 }), konst('nm2', STR, 'gain'),
      term('r'), term('out'), term('gain'),
    ], [
      wire('r.value', 'ip.pair:v'), wire('ip.pair:v', 'out.value'),
      wire('seed.value', 'tv.value'), wire('tv.variant', 'set.variant'), wire('nm.value', 'set.name'), wire('two.value', 'set.value'),
      wire('set.variant', 'ia.pair:g'), wire('ia.pair:g', 'get.variant'), wire('nm2.value', 'get.name'), wire('get.value', 'gain.value'),
    ]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual({ name: 'dmm', volts: 6.6 });
    expect(io.indicator('gain')).toBe(2.5);
  });

  it('in a loop with a shift register the list is copied once, then edited where it lies', async () => {
    const doc = program('Loop', [item('out', 'indicator', list(F64), [])], diagram([
      konst('n', I32, 500), konst('xs', list(F64), [0, 0, 0, 0, 0]), konst('three', I32, 3),
      node('loop', 'loop.for', { tunnels: [{ id: 'i3', dir: 'in' }], shifts: [{ id: 'xs', type: list(F64) }] }, [frame('f0', diagram([
        node('ip', 'inplace', { pairs: [{ id: 'a', kind: 'index' }] }, [frame('f0', diagram([node('inc', 'num.inc')], [
          wire('@in.pair:a', 'inc.x'), wire('inc.value', '@out.pair:a'),
        ]))]),
      ], [wire('@in.sr:xs', 'ip.pair:a'), wire('@in.tun:i3', 'ip.index:a'), wire('ip.pair:a', '@out.sr:xs')]))]),
      term('out'),
    ], [wire('n.value', 'loop.count'), wire('xs.value', 'loop.sr:xs'), wire('three.value', 'loop.tun:i3'), wire('loop.sr:xs', 'out.value')]));
    const before = inplaceCopies();
    const { io } = await runDocs(P, { [P]: doc });
    expect(io.indicator('out')).toEqual([0, 0, 0, 500, 0]);
    expect(inplaceCopies() - before).toBe(1);
    // The constant itself was never edited: a second run starts from zeros again.
    const again = await runDocs(P, { [P]: doc });
    expect(again.io.indicator('out')).toEqual([0, 0, 0, 500, 0]);
  });

  it('reports a field the record lacks and a wrong element type inside', () => {
    const doc = program('Bad', [item('r', 'control', REC, { name: '', volts: 0 })], diagram([
      node('ip', 'inplace', { pairs: [{ id: 'v', kind: 'field', name: 'amps' }] }, [frame('f0', diagram([], []))]), term('r'),
    ], [wire('r.value', 'ip.pair:v')]));
    expect(errorsOf(compileDocs(P, { [P]: doc }))).toContain('In Place Element: the record has no field named "amps".');
    const doc2 = program('Bad2', [item('r', 'control', REC, { name: '', volts: 0 })], diagram([
      node('ip', 'inplace', { pairs: [{ id: 'v', kind: 'field', name: 'volts' }] }, [frame('f0', diagram([konst('t', STR, 'x')], [wire('t.value', '@out.pair:v')]))]),
      term('r'),
    ], [wire('r.value', 'ip.pair:v')]));
    expect(errorsOf(compileDocs(P, { [P]: doc2 }))).toContain('In Place Element: pair v holds a number, but the wire brings text.');
  });

  // C3 (final engine review): the shift-register optimisation must never edit a list another wire still holds.
  const incAt = (id: string) =>
    node(id, 'inplace', { pairs: [{ id: 'a', kind: 'index' }] }, [frame('f0', diagram([node('inc', 'num.inc')], [
      wire('@in.pair:a', 'inc.x'), wire('inc.value', '@out.pair:a'),
    ]))]);

  it('C3: a list also collected by an index tunnel is not edited by the next iteration', async () => {
    const doc = program('Collect', [item('out', 'indicator', list(list(F64)), [])], diagram([
      konst('n', I32, 3), konst('xs', list(F64), [0, 0, 0]),
      node('loop', 'loop.for', { tunnels: [{ id: 't', dir: 'out', mode: 'index' }], shifts: [{ id: 'xs', type: list(F64) }] }, [frame('f0', diagram([
        incAt('ip'),
      ], [wire('@in.sr:xs', 'ip.pair:a'), wire('@in.i', 'ip.index:a'), wire('ip.pair:a', '@out.sr:xs'), wire('ip.pair:a', '@out.tun:t')]))]),
      term('out'),
    ], [wire('n.value', 'loop.count'), wire('xs.value', 'loop.sr:xs'), wire('loop.tun:t', 'out.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual([[1, 0, 0], [1, 1, 0], [1, 1, 1]]);
  });

  it('C3: a list another frame reads through the same tunnel is not edited', async () => {
    // A writes [5, 0] into a Sequence tunnel. Frame 0 feeds it to a loop shift register whose inplace sets index 1.
    // Frame 1 reads the same tunnel and must still see [5, 0].
    const doc = program('FanOut', [item('seen', 'indicator', list(F64), []), item('edited', 'indicator', list(F64), [])], diagram([
      konst('xs', list(F64), [0, 0]), konst('zero', I32, 0),
      node('A', 'inplace', { pairs: [{ id: 'a', kind: 'index' }] }, [frame('f0', diagram([konst('five', F64, 5)], [
        wire('five.value', '@out.pair:a'),
      ]))]),
      node('S', 'sequence', { tunnels: [{ id: 'v', dir: 'in' }, { id: 'e', dir: 'out' }, { id: 's', dir: 'out' }] }, [
        frame('f0', diagram([
          konst('one', I32, 1), konst('cnt', I32, 1),
          node('L', 'loop.for', { tunnels: [{ id: 'k', dir: 'in' }], shifts: [{ id: 'xs', type: list(F64) }] }, [frame('f0', diagram([
            node('B', 'inplace', { pairs: [{ id: 'a', kind: 'index' }] }, [frame('f0', diagram([konst('nine', F64, 9)], [
              wire('nine.value', '@out.pair:a'),
            ]))]),
          ], [wire('@in.sr:xs', 'B.pair:a'), wire('@in.tun:k', 'B.index:a'), wire('B.pair:a', '@out.sr:xs')]))]),
        ], [wire('@in.tun:v', 'L.sr:xs'), wire('one.value', 'L.tun:k'), wire('cnt.value', 'L.count'), wire('L.sr:xs', '@out.tun:e')])),
        frame('f1', diagram([], [wire('@in.tun:v', '@out.tun:s')])),
      ]),
      term('seen'), term('edited'),
    ], [wire('xs.value', 'A.pair:a'), wire('zero.value', 'A.index:a'), wire('A.pair:a', 'S.tun:v'),
      wire('S.tun:s', 'seen.value'), wire('S.tun:e', 'edited.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('edited')).toEqual([5, 9]);
    expect(io.indicator('seen')).toEqual([5, 0]);
  });

  it('C3: a list that left the loop and comes back as the next start value is copied, not edited', async () => {
    // Outer loop: the inner loop's result goes to an index tunnel AND back into the inner loop through the outer
    // shift register. Each outer iteration's collected list must keep its own values.
    const doc = program('Escape', [item('out', 'indicator', list(list(F64)), [])], diagram([
      konst('n', I32, 2), konst('xs', list(F64), [0]), konst('zero', I32, 0),
      node('O', 'loop.for', { tunnels: [{ id: 'z', dir: 'in' }, { id: 't', dir: 'out', mode: 'index' }], shifts: [{ id: 'o', type: list(F64) }] }, [frame('f0', diagram([
        konst('m', I32, 2),
        node('I', 'loop.for', { tunnels: [{ id: 'z', dir: 'in' }], shifts: [{ id: 'xs', type: list(F64) }] }, [frame('f0', diagram([
          incAt('ip'),
        ], [wire('@in.sr:xs', 'ip.pair:a'), wire('@in.tun:z', 'ip.index:a'), wire('ip.pair:a', '@out.sr:xs')]))]),
      ], [wire('@in.sr:o', 'I.sr:xs'), wire('@in.tun:z', 'I.tun:z'), wire('m.value', 'I.count'),
        wire('I.sr:xs', '@out.sr:o'), wire('I.sr:xs', '@out.tun:t')]))]),
      term('out'),
    ], [wire('n.value', 'O.count'), wire('xs.value', 'O.sr:o'), wire('zero.value', 'O.tun:z'), wire('O.tun:t', 'out.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('out')).toEqual([[2], [4]]);
  });

  it('C3: two in-place structures in a row copy once, and the source list is untouched', async () => {
    const doc = program('Chain', [item('xs', 'control', list(F64), [1, 1]), item('out', 'indicator', list(F64), []),
      item('src', 'indicator', list(F64), [])], diagram([
      konst('zero', I32, 0), konst('one', I32, 1),
      incAt('A'), incAt('B'),
      term('xs'), term('out'), term('src'),
    ], [wire('xs.value', 'A.pair:a'), wire('xs.value', 'src.value'), wire('zero.value', 'A.index:a'),
      wire('A.pair:a', 'B.pair:a'), wire('one.value', 'B.index:a'), wire('B.pair:a', 'out.value')]));
    const before = inplaceCopies();
    const { io } = await runDocs(P, { [P]: doc }, { controls: { xs: [1, 1] } });
    expect(io.indicator('out')).toEqual([2, 2]);
    expect(io.indicator('src')).toEqual([1, 1]);
    expect(inplaceCopies() - before).toBe(1);
  });
});

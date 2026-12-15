import { describe, expect, it } from 'vitest';
import { NodeRegistry, resolvePorts } from '../registry';
import { registerAll } from './index';
import { run } from './test-helpers';

const G = [[1, 2, 3], [4, 5, 6]];

describe('2D list nodes', () => {
  it('arr2.index, with defaults outside', () => {
    expect(run('arr2.index', { arr: G, row: 1, col: 2 })).toEqual({ value: 6 });
    expect(run('arr2.index', { arr: G, row: 5, col: 0 })).toEqual({ value: 0 });
    expect(run('arr2.index', { arr: [['a']], row: 1, col: 0 })).toEqual({ value: '' });
    expect(run('arr2.index', { arr: [], row: 0, col: 0 })).toEqual({ value: 0 });
  });
  it('arr2.row and arr2.col', () => {
    expect(run('arr2.row', { arr: G, row: 1 })).toEqual({ value: [4, 5, 6] });
    expect(run('arr2.row', { arr: G, row: 9 })).toEqual({ value: [] });
    expect(run('arr2.col', { arr: G, col: 1 })).toEqual({ value: [2, 5] });
    expect(run('arr2.col', { arr: G, col: 9 })).toEqual({ value: [0, 0] });
  });
  it('arr2.transpose of [[1,2],[3,4]] is [[1,3],[2,4]]', () => {
    expect(run('arr2.transpose', { arr: [[1, 2], [3, 4]] })).toEqual({ value: [[1, 3], [2, 4]] });
    expect(run('arr2.transpose', { arr: G })).toEqual({ value: [[1, 4], [2, 5], [3, 6]] });
    expect(run('arr2.transpose', { arr: [] })).toEqual({ value: [] });
    expect(() => run('arr2.transpose', { arr: [[1], [1, 2]] })).toThrow(/different lengths/);
  });
  it('arr2.reshape is row-major', () => {
    expect(run('arr2.reshape', { arr: [1, 2, 3, 4, 5, 6], rows: 2, cols: 3 })).toEqual({ value: G });
    expect(run('arr2.reshape', { arr: [1, 2, 3, 4, 5, 6], rows: 3, cols: 2 })).toEqual({ value: [[1, 2], [3, 4], [5, 6]] });
    expect(() => run('arr2.reshape', { arr: [1, 2, 3], rows: 2, cols: 2 })).toThrow(/3 elements into 2 by 2/);
  });
  it('arr2.size', () => {
    expect(run('arr2.size', { arr: G })).toEqual({ rows: 2, cols: 3 });
    expect(run('arr2.size', { arr: [] })).toEqual({ rows: 0, cols: 0 });
    expect(run('arr2.size', { arr: [[1], [1, 2, 3]] })).toEqual({ rows: 2, cols: 3 });
  });
  it('port types follow the element type', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const l2 = { k: 'array', of: { k: 'array', of: { k: 'f64' } } } as const;
    expect(resolvePorts(reg.get('arr2.index')!, {}, { arr: l2 })).toMatchObject({ outputs: [{ type: { k: 'f64' } }] });
    expect(resolvePorts(reg.get('arr2.row')!, {}, { arr: l2 })).toMatchObject({ outputs: [{ type: { k: 'array', of: { k: 'f64' } } }] });
    expect(resolvePorts(reg.get('arr2.col')!, {}, { arr: l2 })).toMatchObject({ outputs: [{ type: { k: 'array', of: { k: 'f64' } } }] });
    expect(resolvePorts(reg.get('arr2.transpose')!, {}, { arr: l2 })).toMatchObject({ outputs: [{ type: l2 }] });
    expect(resolvePorts(reg.get('arr2.reshape')!, {}, { arr: { k: 'array', of: { k: 'f64' } }, rows: { k: 'i32' }, cols: { k: 'i32' } })).toMatchObject({ outputs: [{ type: l2 }] });
    expect(resolvePorts(reg.get('arr2.index')!, {}, { arr: { k: 'array', of: { k: 'f64' } } })).toHaveProperty('error');
  });
});

describe('list nodes (more)', () => {
  it('arr.search gives the first index or -1, with deep equality', () => {
    expect(run('arr.search', { arr: [5, 6, 7, 6], value: 6 })).toEqual({ index: 1 });
    expect(run('arr.search', { arr: [5, 6, 7, 6], value: 6, start: 2 })).toEqual({ index: 3 });
    expect(run('arr.search', { arr: [5], value: 9 })).toEqual({ index: -1 });
    expect(run('arr.search', { arr: [{ a: 1 }, { a: 2 }], value: { a: 2 } })).toEqual({ index: 1 });
    expect(run('arr.search', { arr: [[1, 2], [3]], value: [3] })).toEqual({ index: 1 });
    expect(run('arr.search', { arr: [1n, 2n], value: 2n })).toEqual({ index: 1 });
  });
  it('arr.replaceAt leaves the input alone and ignores an outside index', () => {
    const a = [1, 2, 3];
    expect(run('arr.replaceAt', { arr: a, index: 1, value: 9 })).toEqual({ arr: [1, 9, 3] });
    expect(a).toEqual([1, 2, 3]);
    expect(run('arr.replaceAt', { arr: a, index: 3, value: 9 })).toEqual({ arr: [1, 2, 3] });
    expect(run('arr.replaceAt', { arr: a, index: -1, value: 9 })).toEqual({ arr: [1, 2, 3] });
  });
  it('arr.rotate moves elements toward higher positions', () => {
    expect(run('arr.rotate', { arr: [1, 2, 3, 4], n: 1 })).toEqual({ arr: [4, 1, 2, 3] });
    expect(run('arr.rotate', { arr: [1, 2, 3, 4], n: -1 })).toEqual({ arr: [2, 3, 4, 1] });
    expect(run('arr.rotate', { arr: [1, 2, 3, 4], n: 6 })).toEqual({ arr: [3, 4, 1, 2] });
    expect(run('arr.rotate', { arr: [], n: 3 })).toEqual({ arr: [] });
  });
  it('arr.split at an index', () => {
    expect(run('arr.split', { arr: [1, 2, 3, 4], index: 1 })).toEqual({ first: [1], second: [2, 3, 4] });
    expect(run('arr.split', { arr: [1, 2], index: 9 })).toEqual({ first: [1, 2], second: [] });
    expect(run('arr.split', { arr: [1, 2], index: -3 })).toEqual({ first: [], second: [1, 2] });
  });
  it('arr.decimate keeps every nth element', () => {
    expect(run('arr.decimate', { arr: [0, 1, 2, 3, 4, 5, 6], n: 3 })).toEqual({ arr: [0, 3, 6] });
    expect(run('arr.decimate', { arr: [0, 1, 2, 3, 4], n: 2, offset: 1 })).toEqual({ arr: [1, 3] });
    expect(() => run('arr.decimate', { arr: [1], n: 0 })).toThrow(/1 or more/);
  });
  it('arr.unique keeps first occurrences in order', () => {
    expect(run('arr.unique', { arr: [3, 1, 3, 2, 1] })).toEqual({ arr: [3, 1, 2], removed: 2 });
    expect(run('arr.unique', { arr: ['a', 'a'] })).toEqual({ arr: ['a'], removed: 1 });
    expect(run('arr.unique', { arr: [[1], [1], [2]] })).toEqual({ arr: [[1], [2]], removed: 1 });
  });
  it('arr.toTable writes delimited text, numbers as %.6g', () => {
    expect(run('arr.toTable', { arr: [[1, 2.5], [3, 4]] })).toEqual({ text: '1\t2.5\n3\t4' });
    expect(run('arr.toTable', { arr: [[1, 2]] }, { delimiter: ',' })).toEqual({ text: '1,2' });
    expect(run('arr.toTable', { arr: [[1234567, 0.0000123456789, 0.1 + 0.2, 100000, 1e21]] }, { delimiter: ',' }))
      .toEqual({ text: '1.23457e+06,1.23457e-05,0.3,100000,1e+21' });
    expect(run('arr.toTable', { arr: [[true, 'x', NaN, Infinity, -Infinity, 5n]] }, { delimiter: ',' })).toEqual({ text: 'true,x,nan,inf,-inf,5' });
    expect(run('arr.toTable', { arr: [['a,b', 'say "hi"', 'l1\nl2']] }, { delimiter: ',' })).toEqual({ text: '"a,b","say ""hi""","l1\nl2"' });
    expect(run('arr.toTable', { arr: [] })).toEqual({ text: '' });
  });
  it('arr.fromTable reads numbers or text and round-trips', () => {
    expect(run('arr.fromTable', { text: '1\t2\n3\t4' })).toEqual({ arr: [[1, 2], [3, 4]] });
    expect(run('arr.fromTable', { text: '1,2\r\n3,x\r\n' }, { delimiter: ',' })).toEqual({ arr: [[1, 2], [3, NaN]] });
    expect(run('arr.fromTable', { text: 'a,b\n"c,d","e ""f"""' }, { delimiter: ',', as: 'text' })).toEqual({ arr: [['a', 'b'], ['c,d', 'e "f"']] });
    expect(run('arr.fromTable', { text: '' })).toEqual({ arr: [] });
    expect(run('arr.fromTable', { text: 'inf\t-inf\tnan' }).arr[0].slice(0, 2)).toEqual([Infinity, -Infinity]);
    expect(run('arr.fromTable', { text: '1e-3\t 2 ' })).toEqual({ arr: [[0.001, 2]] });
    const src = [[1, 2.5, -3e-7], [1234567, 0, 42]];
    const back = run('arr.fromTable', { text: run('arr.toTable', { arr: src }).text }).arr;
    expect(back[0][2]).toBeCloseTo(-3e-7);
    expect(back[1]).toEqual([1234570, 0, 42]);   // %.6g keeps six significant digits
  });
  it('fromTable output type follows the as setting', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const l2 = (k: string) => ({ k: 'array', of: { k: 'array', of: { k } } });
    expect(resolvePorts(reg.get('arr.fromTable')!, {}, { text: { k: 'string' } })).toMatchObject({ outputs: [{ type: l2('f64') }] });
    expect(resolvePorts(reg.get('arr.fromTable')!, { as: 'text' }, { text: { k: 'string' } })).toMatchObject({ outputs: [{ type: l2('string') }] });
  });
});

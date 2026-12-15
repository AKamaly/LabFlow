// List nodes. Lists are plain arrays; indexes start at 0.
import { z } from 'zod';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { defaultLike, indexedIds } from './util';
import { checkListLength, elementCount } from '../limits';

const I = { k: 'i32' } as const;
const F = { k: 'f64' } as const;
const L = (of: PortDef['type']) => ({ arrayOf: of }) as const;
const ANY_LIST = L({ any: true });

const build: NodeDef<{ count: number; concat: boolean }> = {
  kind: 'arr.build', title: 'Build List', category: 'Lists', aliases: ['build array', 'build list', 'append', 'make list', 'concatenate'], glyph: '[+]',
  inputs: (c) => indexedIds(c.count).map((id, n): PortDef => ({
    id, label: `${c.concat ? 'list' : 'element'} ${n + 1}`,
    type: c.concat ? (n === 0 ? ANY_LIST : { sameAs: 'in0' }) : (n === 0 ? { any: true } : { sameAs: 'in0' }),
  })),
  outputs: (c) => [{ id: 'arr', label: 'list', type: c.concat ? { sameAs: 'in0' } : L({ sameAs: 'in0' }) }],
  config: z.object({ count: z.number().int().min(1).max(64).default(2), concat: z.boolean().default(false) }),
  effects: 'pure',
  doc: 'Builds a list from its inputs. Each input is one element. With the concat setting on, each input is itself a list and they are joined end to end instead of nested.',
  evaluate: (i, _c, cfg) => {
    const vals = indexedIds(cfg.count).map((id) => i[id]);
    if (cfg.concat) checkListLength(vals.reduce<number>((n, v) => n + (Array.isArray(v) ? v.length : 1), 0), 'Build List');
    return { arr: cfg.concat ? vals.flatMap((v) => (Array.isArray(v) ? v : [v])) : vals };
  },
};

const index: NodeDef = {
  kind: 'arr.index', title: 'Index List', category: 'Lists', aliases: ['index array', 'element', 'get', 'at', 'nth'], glyph: '[i]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'index', label: 'index', type: I, optional: true, default: 0 }],
  outputs: [{ id: 'value', label: 'element', type: { elementOf: 'arr' } }], effects: 'pure',
  doc: 'Gives the element at a position, counting from 0. A position outside the list gives the default value for the element type (0, empty text or false) instead of an error.',
  evaluate: (i) => {
    const arr = i.arr as unknown[];
    const n = Math.trunc(Number(i.index ?? 0));
    if (n >= 0 && n < arr.length) return { value: arr[n] };
    // An empty list carries no element to copy the shape of. Leaving the output unset makes the scheduler give
    // the compiled element type's default (0, empty text, false, an empty record...).
    return arr.length ? { value: defaultLike(arr[0]) } : {};
  },
};

const subset: NodeDef = {
  kind: 'arr.subset', title: 'List Subset', category: 'Lists', aliases: ['array subset', 'slice', 'sublist', 'take'], glyph: '[a:b]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'index', label: 'start', type: I, optional: true, default: 0 }, { id: 'length', label: 'length', type: I }],
  outputs: [{ id: 'sub', label: 'subset', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Takes a run of elements starting at a position. A length that reaches past the end is cut short, and a start past the end gives an empty list.',
  evaluate: (i) => {
    const arr = i.arr as unknown[];
    const start = Math.max(0, Math.trunc(Number(i.index ?? 0)));
    return { sub: arr.slice(start, start + Math.max(0, Math.trunc(Number(i.length)))) };
  },
};

const length: NodeDef = {
  kind: 'arr.length', title: 'List Length', category: 'Lists', aliases: ['array size', 'size', 'count', 'length'], glyph: 'len',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }], outputs: [{ id: 'value', label: 'length', type: I }], effects: 'pure',
  doc: 'Counts the elements in a list.',
  evaluate: (i) => ({ value: (i.arr as unknown[]).length }),
};

const init: NodeDef = {
  kind: 'arr.init', title: 'Initialize List', category: 'Lists', aliases: ['initialize array', 'repeat', 'fill', 'new list'], glyph: '[n]',
  inputs: [{ id: 'element', label: 'element', type: { any: true } }, { id: 'size', label: 'size', type: I }],
  outputs: [{ id: 'arr', label: 'list', type: L({ sameAs: 'element' }) }], effects: 'pure',
  doc: 'Makes a list of a given size where every element is a copy of the same value.',
  evaluate: (i) => {
    const n = Math.max(0, Math.trunc(Number(i.size)));
    checkListLength(n, 'Initialize List');
    // A list of lists counts every inner element too: 10,000 copies of a 10,000-element list is 100 million.
    if (n > 0) checkListLength(n * elementCount(i.element), 'Initialize List');
    return { arr: Array.from({ length: n }, () => structuredClone(i.element)) };
  },
};

const insert: NodeDef = {
  kind: 'arr.insert', title: 'Insert Into List', category: 'Lists', aliases: ['insert into array', 'insert', 'add element'], glyph: '[+i]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'element', label: 'element', type: { elementOf: 'arr' } },
    { id: 'index', label: 'index', type: I, optional: true, default: -1 }],
  outputs: [{ id: 'arr', label: 'list', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Puts an element into a list at a position and shifts the later elements along. An index of -1, a negative index, or one past the end adds the element at the end. The input list is not changed.',
  evaluate: (i) => {
    checkListLength((i.arr as unknown[]).length + 1, 'Insert Into List');
    const arr = [...(i.arr as unknown[])];
    const n = Math.trunc(Number(i.index ?? -1));
    arr.splice(n < 0 || n > arr.length ? arr.length : n, 0, i.element);
    return { arr };
  },
};

const del: NodeDef = {
  kind: 'arr.delete', title: 'Delete From List', category: 'Lists', aliases: ['delete from array', 'remove', 'cut'], glyph: '[-i]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'index', label: 'index', type: I },
    { id: 'length', label: 'length', type: I, optional: true, default: 1 }],
  outputs: [{ id: 'arr', label: 'list', type: { sameAs: 'arr' } }, { id: 'deleted', label: 'deleted', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Removes a run of elements, one by default. It gives the remaining list and the removed elements. A run that reaches past the end is cut short.',
  evaluate: (i) => {
    const arr = [...(i.arr as unknown[])];
    const start = Math.max(0, Math.trunc(Number(i.index)));
    const deleted = arr.splice(start, Math.max(0, Math.trunc(Number(i.length ?? 1))));
    return { arr, deleted };
  },
};

const cmpAny = (a: any, b: any) => (typeof a === 'number' && typeof b === 'number' ? a - b : a < b ? -1 : a > b ? 1 : 0);
const sort: NodeDef = {
  kind: 'arr.sort', title: 'Sort List', category: 'Lists', aliases: ['sort array', 'order', 'ascending'], glyph: '[<]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }], outputs: [{ id: 'arr', label: 'sorted', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Sorts a list from smallest to largest. Numbers sort by value and text sorts alphabetically. The input list is not changed.',
  evaluate: (i) => ({ arr: [...(i.arr as unknown[])].sort(cmpAny) }),
};

const reverse: NodeDef = {
  kind: 'arr.reverse', title: 'Reverse List', category: 'Lists', aliases: ['reverse array', 'flip'], glyph: '[>]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }], outputs: [{ id: 'arr', label: 'reversed', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Puts a list in the opposite order. The input list is not changed.',
  evaluate: (i) => ({ arr: [...(i.arr as unknown[])].reverse() }),
};

const NLIST = L({ numeric: true });
const nums = (v: unknown): number[] => (v as unknown[]).map(Number);

const minMax: NodeDef = {
  kind: 'arr.minMax', title: 'List Min and Max', category: 'Lists', aliases: ['array max min', 'min', 'max', 'extremes'], glyph: 'm/M',
  inputs: [{ id: 'arr', label: 'list', type: NLIST }],
  outputs: [{ id: 'min', label: 'min', type: F }, { id: 'max', label: 'max', type: F }, { id: 'minIndex', label: 'min index', type: I }, { id: 'maxIndex', label: 'max index', type: I }],
  effects: 'pure',
  doc: 'Finds the smallest and largest numbers in a list and where each first occurs. An empty list gives not-a-number for both and -1 for the positions.',
  evaluate: (i) => {
    const a = nums(i.arr);
    if (!a.length) return { min: NaN, max: NaN, minIndex: -1, maxIndex: -1 };
    let lo = 0;
    let hi = 0;
    a.forEach((v, n) => {
      if (v < a[lo]) lo = n;
      if (v > a[hi]) hi = n;
    });
    return { min: a[lo], max: a[hi], minIndex: lo, maxIndex: hi };
  },
};

const sumOf = (a: number[]) => a.reduce((s, v) => s + v, 0);
const meanOf = (a: number[]) => (a.length ? sumOf(a) / a.length : NaN);
const stat = (kind: string, title: string, aliases: string[], glyph: string, doc: string, f: (a: number[]) => number): NodeDef => ({
  kind, title, category: 'Lists', aliases, glyph, inputs: [{ id: 'arr', label: 'list', type: NLIST }],
  outputs: [{ id: 'value', label: 'result', type: F }], effects: 'pure', doc, evaluate: (i) => ({ value: f(nums(i.arr)) }),
});

export function registerLists(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [
    build, index, subset, length, init, insert, del, sort, reverse, minMax,
    stat('arr.sum', 'List Sum', ['sum array', 'sum', 'total', 'add all'], 'Σ', 'Adds up all the numbers in a list. An empty list gives 0.', sumOf),
    stat('arr.mean', 'List Mean', ['mean', 'average', 'avg'], 'x̄', 'Gives the average of the numbers in a list. An empty list gives not-a-number.', meanOf),
    stat('arr.stdev', 'List Standard Deviation', ['stdev', 'standard deviation', 'sigma', 'std'], 'σ',
      'Gives the sample standard deviation of the numbers in a list, dividing by n minus 1. A list with fewer than two numbers gives not-a-number.',
      (a) => {
        if (a.length < 2) return NaN;
        const m = meanOf(a);
        return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
      }),
  ];
  for (const d of defs) reg.register(d);
}

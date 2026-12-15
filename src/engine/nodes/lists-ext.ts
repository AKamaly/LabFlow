// More list nodes: 2D lists, searching, editing, and delimited text. Lists are plain arrays; indexes start at 0.
import { z } from 'zod';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { deepEqual } from '../../shared/types/equal';
import { defaultLike } from './util';

const I = { k: 'i32' } as const;
const S = { k: 'string' } as const;
const L = (of: PortDef['type']) => ({ arrayOf: of }) as const;
const ANY_LIST = L({ any: true });
const ANY_GRID = L(L({ any: true }));
const idx = (v: unknown, dflt = 0) => Math.trunc(Number(v ?? dflt));

/** A default for the element type of a 2D list: taken from its first element, else 0. */
function gridDefault(grid: unknown[][]): unknown {
  for (const row of grid) if (row.length) return defaultLike(row[0]);
  return 0;
}


const keyOf = (v: unknown): string =>
  typeof v === 'object' && v !== null ? `o:${JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x))}` : `${typeof v}:${String(v)}`;

// ---- 2D lists ----

const arr2Index: NodeDef = {
  kind: 'arr2.index', title: 'Index 2D List', category: 'Lists', aliases: ['index 2d array', 'cell', 'element', 'get cell', 'matrix element'], glyph: '[r,c]',
  inputs: [{ id: 'arr', label: '2D list', type: ANY_GRID }, { id: 'row', label: 'row', type: I, optional: true, default: 0 }, { id: 'col', label: 'column', type: I, optional: true, default: 0 }],
  outputs: [{ id: 'value', label: 'element', type: { elementOf: 'arr', depth: 2 } }], effects: 'pure',
  doc: 'Gives the element at a row and a column of a 2D list, counting from 0. A position outside the list gives the default value for the element type (0, empty text or false) instead of an error.',
  evaluate: (i) => {
    const g = i.arr as unknown[][];
    const row = g[idx(i.row)];
    const col = idx(i.col);
    return { value: row && col >= 0 && col < row.length ? row[col] : gridDefault(g) };
  },
};

const arr2Row: NodeDef = {
  kind: 'arr2.row', title: '2D List Row', category: 'Lists', aliases: ['row', 'get row', 'matrix row'], glyph: '[r,:]',
  inputs: [{ id: 'arr', label: '2D list', type: ANY_GRID }, { id: 'row', label: 'row', type: I }],
  outputs: [{ id: 'value', label: 'row', type: { elementOf: 'arr' } }], effects: 'pure',
  doc: 'Gives one row of a 2D list as a list. A row outside the list gives an empty list.',
  evaluate: (i) => {
    const row = (i.arr as unknown[][])[idx(i.row)];
    return { value: row ? [...row] : [] };
  },
};

const arr2Col: NodeDef = {
  kind: 'arr2.col', title: '2D List Column', category: 'Lists', aliases: ['column', 'get column', 'matrix column'], glyph: '[:,c]',
  inputs: [{ id: 'arr', label: '2D list', type: ANY_GRID }, { id: 'col', label: 'column', type: I }],
  outputs: [{ id: 'value', label: 'column', type: L({ elementOf: 'arr', depth: 2 }) }], effects: 'pure',
  doc: 'Gives one column of a 2D list as a list with one element per row. A row too short to have that column contributes the default value for the element type.',
  evaluate: (i) => {
    const g = i.arr as unknown[][];
    const c = idx(i.col);
    const dflt = gridDefault(g);
    return { value: g.map((row) => (c >= 0 && c < row.length ? row[c] : structuredClone(dflt))) };
  },
};

const transpose: NodeDef = {
  kind: 'arr2.transpose', title: 'Transpose 2D List', category: 'Lists', aliases: ['transpose', 'swap rows and columns', 'matrix transpose'], glyph: '[T]',
  inputs: [{ id: 'arr', label: '2D list', type: ANY_GRID }], outputs: [{ id: 'value', label: 'transposed', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Swaps rows and columns, so the element at row r and column c moves to row c and column r. Every row must have the same length, otherwise it is an error. An empty list stays empty.',
  evaluate: (i) => {
    const g = i.arr as unknown[][];
    if (!g.length) return { value: [] };
    const w = g[0].length;
    const bad = g.find((r) => r.length !== w);
    if (bad) throw new Error(`Transpose needs rows of equal length, but the rows have different lengths (${w} and ${bad.length}).`);
    return { value: Array.from({ length: w }, (_, c) => g.map((row) => row[c])) };
  },
};

const reshape: NodeDef = {
  kind: 'arr2.reshape', title: 'Reshape List', category: 'Lists', aliases: ['reshape', 'fold', '1d to 2d', 'make 2d'], glyph: '[r*c]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'rows', label: 'rows', type: I }, { id: 'cols', label: 'columns', type: I }],
  outputs: [{ id: 'value', label: '2D list', type: L({ sameAs: 'arr' }) }], effects: 'pure',
  doc: 'Folds a flat list into a 2D list, filling row by row (row-major). Rows times columns must equal the number of elements, otherwise it is an error.',
  evaluate: (i) => {
    const a = i.arr as unknown[];
    const [rows, cols] = [idx(i.rows), idx(i.cols)];
    if (rows < 0 || cols < 0 || rows * cols !== a.length) throw new Error(`Cannot reshape ${a.length} elements into ${rows} by ${cols}.`);
    return { value: Array.from({ length: rows }, (_, r) => a.slice(r * cols, (r + 1) * cols)) };
  },
};

const size: NodeDef = {
  kind: 'arr2.size', title: '2D List Size', category: 'Lists', aliases: ['matrix size', 'dimensions', 'rows and columns', 'array size'], glyph: 'r*c',
  inputs: [{ id: 'arr', label: '2D list', type: ANY_GRID }],
  outputs: [{ id: 'rows', label: 'rows', type: I }, { id: 'cols', label: 'columns', type: I }], effects: 'pure',
  doc: 'Counts the rows and columns of a 2D list. When rows differ in length, the column count is the longest row.',
  evaluate: (i) => {
    const g = i.arr as unknown[][];
    return { rows: g.length, cols: g.reduce((m, r) => Math.max(m, r.length), 0) };
  },
};

// ---- more 1D list nodes ----

const search: NodeDef = {
  kind: 'arr.search', title: 'Search List', category: 'Lists', aliases: ['search array', 'find', 'index of', 'position'], glyph: '[?]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'value', label: 'value', type: { elementOf: 'arr' } }, { id: 'start', label: 'start at', type: I, optional: true, default: 0 }],
  outputs: [{ id: 'index', label: 'index', type: I }], effects: 'pure',
  doc: 'Finds the first element equal to a value, starting at a position (default 0), and gives its position. When nothing matches the result is -1. Records and nested lists match when every part is equal.',
  evaluate: (i) => {
    const a = i.arr as unknown[];
    for (let n = Math.max(0, idx(i.start)); n < a.length; n++) if (deepEqual(a[n], i.value)) return { index: n };
    return { index: -1 };
  },
};

const replaceAt: NodeDef = {
  kind: 'arr.replaceAt', title: 'Replace List Element', category: 'Lists', aliases: ['replace array subset', 'set element', 'replace element', 'set at'], glyph: '[i=]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'index', label: 'index', type: I }, { id: 'value', label: 'value', type: { elementOf: 'arr' } }],
  outputs: [{ id: 'arr', label: 'list', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Gives a copy of the list with one element replaced. An index outside the list changes nothing. The input list is not changed.',
  evaluate: (i) => {
    const a = [...(i.arr as unknown[])];
    const n = idx(i.index);
    if (n >= 0 && n < a.length) a[n] = i.value;
    return { arr: a };
  },
};

const rotate: NodeDef = {
  kind: 'arr.rotate', title: 'Rotate List', category: 'Lists', aliases: ['rotate array', 'shift', 'circular shift'], glyph: '[<>]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'n', label: 'places', type: I }], outputs: [{ id: 'arr', label: 'list', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Moves every element a number of places toward higher positions, and the ones that fall off the end come back at the start, so [1, 2, 3, 4] rotated by 1 is [4, 1, 2, 3]. A negative number rotates the other way.',
  evaluate: (i) => {
    const a = i.arr as unknown[];
    if (!a.length) return { arr: [] };
    const k = ((idx(i.n) % a.length) + a.length) % a.length;
    return { arr: k ? [...a.slice(-k), ...a.slice(0, -k)] : [...a] };
  },
};

const split: NodeDef = {
  kind: 'arr.split', title: 'Split List', category: 'Lists', aliases: ['split array', 'cut', 'divide list'], glyph: '[a|b]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'index', label: 'index', type: I }],
  outputs: [{ id: 'first', label: 'first', type: { sameAs: 'arr' } }, { id: 'second', label: 'second', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Cuts a list in two at a position. The first part holds the elements before the position and the second part the rest. A position below 0 or past the end puts everything on one side.',
  evaluate: (i) => {
    const a = i.arr as unknown[];
    const n = Math.min(Math.max(0, idx(i.index)), a.length);
    return { first: a.slice(0, n), second: a.slice(n) };
  },
};

const decimate: NodeDef = {
  kind: 'arr.decimate', title: 'Decimate List', category: 'Lists', aliases: ['decimate array', 'downsample', 'every nth', 'skip'], glyph: '[/n]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }, { id: 'n', label: 'factor', type: I }, { id: 'offset', label: 'start at', type: I, optional: true, default: 0 }],
  outputs: [{ id: 'arr', label: 'list', type: { sameAs: 'arr' } }], effects: 'pure',
  doc: 'Keeps every nth element, starting at a position (default 0), and drops the rest. A factor of 3 keeps positions 0, 3, 6 and so on. The factor must be 1 or more.',
  evaluate: (i) => {
    const n = idx(i.n);
    if (n < 1) throw new Error(`Decimate factor must be 1 or more, got ${n}.`);
    return { arr: (i.arr as unknown[]).filter((_, p) => p >= Math.max(0, idx(i.offset)) && (p - Math.max(0, idx(i.offset))) % n === 0) };
  },
};

const unique: NodeDef = {
  kind: 'arr.unique', title: 'Unique Elements', category: 'Lists', aliases: ['unique', 'distinct', 'remove duplicates', 'dedupe', 'set'], glyph: '[u]',
  inputs: [{ id: 'arr', label: 'list', type: ANY_LIST }],
  outputs: [{ id: 'arr', label: 'unique', type: { sameAs: 'arr' } }, { id: 'removed', label: 'removed', type: I }], effects: 'pure',
  doc: 'Removes repeated elements and keeps the first of each, in the original order. It also gives how many were removed. Records and nested lists count as equal when every part is equal.',
  evaluate: (i) => {
    const a = i.arr as unknown[];
    const seen = new Set<string>();
    const arr = a.filter((v) => {
      const k = keyOf(v);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return { arr, removed: a.length - arr.length };
  },
};

// ---- delimited text ----

/** C-style %.6g: six significant digits, exponent form outside 1e-4 to 1e6, trailing zeros dropped. */
export function formatG(x: number, precision = 6): string {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x < 0 ? '-inf' : 'inf';
  if (x === 0) return '0';
  const exp = Number(x.toExponential(precision - 1).split('e')[1]);
  const trim = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);
  if (exp < -4 || exp >= precision) {
    const [m, e] = x.toExponential(precision - 1).split('e');
    const n = Number(e);
    return `${trim(m)}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`;
  }
  return trim(x.toFixed(Math.max(0, precision - 1 - exp)));
}

function cell(v: unknown, delim: string): string {
  const s = typeof v === 'number' ? formatG(v) : typeof v === 'bigint' ? v.toString() : typeof v === 'boolean' ? String(v)
    : typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v);
  return typeof v === 'string' && (s.includes(delim) || /["\r\n]/.test(s)) ? `"${s.replace(/"/g, '""')}"` : s;
}

const delimiter = z.string().min(1).default('\t');

const toTable: NodeDef<{ delimiter: string }> = {
  kind: 'arr.toTable', title: 'List to Table Text', category: 'Lists', aliases: ['array to spreadsheet string', 'to csv', 'table to text', 'to table'], glyph: '[>t]',
  inputs: [{ id: 'arr', label: '2D list', type: ANY_GRID }], outputs: [{ id: 'text', label: 'text', type: S }],
  config: z.object({ delimiter }), effects: 'pure',
  doc: 'Writes a 2D list as delimited text, one line per row. The delimiter setting defaults to a tab. Numbers use six significant digits (like %.6g), so 1234567 is written 1.23457e+06; text that holds the delimiter, a quote or a line break is wrapped in quotes. There is no line break after the last row.',
  evaluate: (i, _c, cfg) => ({ text: (i.arr as unknown[][]).map((row) => row.map((v) => cell(v, cfg.delimiter)).join(cfg.delimiter)).join('\n') }),
};

function parseTable(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let pending = false;
  for (let p = 0; p < text.length;) {
    const c = text[p];
    if (quoted) {
      if (c === '"' && text[p + 1] === '"') {
        field += '"';
        p += 2;
      } else {
        if (c === '"') quoted = false;
        else field += c;
        p++;
      }
    } else if (c === '"' && field === '') {
      quoted = true;
      pending = true;
      p++;
    } else if (text.startsWith(delim, p)) {
      row.push(field);
      field = '';
      pending = true;
      p += delim.length;
    } else if (c === '\r' || c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      pending = false;
      p += c === '\r' && text[p + 1] === '\n' ? 2 : 1;
    } else {
      field += c;
      pending = true;
      p++;
    }
  }
  if (pending) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
function toNumber(s: string): number {
  const t = s.trim();
  if (DECIMAL.test(t)) return Number(t);
  if (/^[+-]?inf(inity)?$/i.test(t)) return t.startsWith('-') ? -Infinity : Infinity;
  return NaN;
}

const fromTable: NodeDef<{ delimiter: string; as: 'number' | 'text' }> = {
  kind: 'arr.fromTable', title: 'Table Text to List', category: 'Lists', aliases: ['spreadsheet string to array', 'from csv', 'text to table', 'parse csv', 'from table'], glyph: '[t>]',
  inputs: [{ id: 'text', label: 'text', type: S }],
  outputs: (c) => [{ id: 'arr', label: '2D list', type: { k: 'array', of: { k: 'array', of: c.as === 'text' ? S : { k: 'f64' } } } }],
  config: z.object({ delimiter, as: z.enum(['number', 'text']).default('number') }), effects: 'pure',
  doc: 'Reads delimited text into a 2D list, one row per line. The delimiter setting defaults to a tab. The as setting picks the element type: number (the default, where anything that is not a number, including an empty cell, becomes not-a-number; inf and nan are understood) or text. Quoted cells may hold the delimiter and line breaks, and a doubled quote stands for one quote. One line break at the very end is ignored.',
  evaluate: (i, _c, cfg) => {
    const rows = parseTable(String(i.text), cfg.delimiter);
    return { arr: cfg.as === 'text' ? rows : rows.map((r) => r.map(toNumber)) };
  },
};

export function registerListsExt(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [arr2Index, arr2Row, arr2Col, transpose, reshape, size, search, replaceAt, rotate, split, decimate, unique, toTable, fromTable];
  for (const d of defs) reg.register(d);
}

// File and path nodes. Relative paths resolve against the program's folder.
// Error codes: 5001 read failed, 5002 write failed.
import { mkdir, readFile, stat, writeFile, appendFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import type { NodeContext, NodeDef, NodeRegistry } from '../registry';
import { ERR_IN, ERR_OUT, NodeError, guarded } from './errflow';

const S = { k: 'string' } as const;
const P = { k: 'path' } as const;
const PATH_IN = { id: 'path', label: 'path', type: P } as const;

export const resolvePath = (ctx: NodeContext, p: unknown): string => {
  const s = String(p ?? '');
  if (!s) throw new Error('A path is needed.');
  return isAbsolute(s) ? s : resolve(ctx.programDir, s);
};

/** C's %.9g: nine significant digits, trailing zeros dropped, exponent form for very small or large values. */
export function formatG9(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x < 0 ? '-inf' : 'inf';
  if (x === 0) return Object.is(x, -0) ? '-0' : '0';
  const exp = Number(x.toExponential(8).split('e')[1]);
  if (exp < -4 || exp >= 9) {
    const [m, e] = x.toExponential(8).split('e');
    const mant = m.includes('.') ? m.replace(/0+$/, '').replace(/\.$/, '') : m;
    const en = Number(e);
    return `${mant}e${en < 0 ? '-' : '+'}${String(Math.abs(en)).padStart(2, '0')}`;
  }
  const fixed = x.toFixed(Math.max(0, 8 - exp));
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

const csvField = (v: unknown): string => {
  const s = typeof v === 'number' ? formatG9(v) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvLine = (vals: unknown[]): string => `${vals.map(csvField).join(',')}\n`;

/** RFC 4180 parser: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  let any = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
      continue;
    }
    if (c === '"') { inQ = true; any = true; }
    else if (c === ',') { row.push(field); field = ''; any = true; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = ''; any = false;
    } else { field += c; any = true; }
  }
  if (any || field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const ioErr = (code: number, verb: string, p: string, e: unknown) =>
  new NodeError(code, `Could not ${verb} ${p}: ${e instanceof Error ? e.message : String(e)}`);

const writeText: NodeDef<{ mode: 'overwrite' | 'append' }> = {
  kind: 'file.writeText', title: 'Write Text File', category: 'Files', aliases: ['write file', 'save text', 'append text', 'write'], glyph: 'txt>',
  inputs: [PATH_IN, { id: 'text', label: 'text', type: S }, ERR_IN],
  outputs: [{ id: 'path', label: 'path', type: P }, ERR_OUT],
  config: z.object({ mode: z.enum(['overwrite', 'append']).default('overwrite') }), effects: 'io',
  doc: 'Writes text to a file. In overwrite mode the file is replaced; in append mode the text is added to the end. Missing folders are created, and a relative path is taken from the program\'s own folder.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, 5002, { path: String(i.path ?? '') }, async () => {
    const p = resolvePath(ctx, i.path);
    try {
      await mkdir(dirname(p), { recursive: true });
      await (cfg.mode === 'append' ? appendFile(p, String(i.text), 'utf8') : writeFile(p, String(i.text), 'utf8'));
    } catch (e) { throw ioErr(5002, 'write', p, e); }
    return { path: p };
  }),
};

const readText: NodeDef = {
  kind: 'file.readText', title: 'Read Text File', category: 'Files', aliases: ['read file', 'load text', 'open text'], glyph: '>txt',
  inputs: [PATH_IN, ERR_IN],
  outputs: [{ id: 'text', label: 'text', type: S }, ERR_OUT], effects: 'io',
  doc: 'Reads a whole file as UTF-8 text. A missing or unreadable file gives empty text and an error rather than stopping the run.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5001, { text: '' }, async () => {
    const p = resolvePath(ctx, i.path);
    try { return { text: await readFile(p, 'utf8') }; } catch (e) { throw ioErr(5001, 'read', p, e); }
  }),
};

const appendCsvRow: NodeDef = {
  kind: 'file.appendCsvRow', title: 'Append CSV Row', category: 'Files', aliases: ['csv', 'log row', 'append row', 'write csv'], glyph: 'csv+',
  inputs: [PATH_IN, { id: 'values', label: 'values', type: { arrayOf: { any: true } } },
    { id: 'header', label: 'header', type: { k: 'array', of: S }, optional: true, default: [] }, ERR_IN],
  outputs: [{ id: 'path', label: 'path', type: P }, ERR_OUT], effects: 'io',
  doc: 'Adds one row to a CSV file. Numbers are written with nine significant digits, and text that holds a comma, a quote or a line break is quoted. The optional header row is written only when the file is new or empty.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5002, { path: String(i.path ?? '') }, async () => {
    const p = resolvePath(ctx, i.path);
    try {
      await mkdir(dirname(p), { recursive: true });
      const isNew = await stat(p).then((s) => s.size === 0, () => true);
      const header = (i.header as unknown[] | undefined) ?? [];
      await appendFile(p, (isNew && header.length ? csvLine(header) : '') + csvLine(i.values as unknown[]), 'utf8');
    } catch (e) { throw ioErr(5002, 'write', p, e); }
    return { path: p };
  }),
};

const readCsv: NodeDef = {
  kind: 'file.readCsv', title: 'Read CSV File', category: 'Files', aliases: ['csv', 'load csv', 'read table', 'parse csv'], glyph: '>csv',
  inputs: [PATH_IN, ERR_IN],
  outputs: [{ id: 'rows', label: 'rows', type: { k: 'array', of: { k: 'array', of: S } } }, ERR_OUT], effects: 'io',
  doc: 'Reads a CSV file into a list of rows, each a list of text cells. Quoted cells, doubled quotes and line breaks inside quotes are handled. Convert cells to numbers with Parse Number.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5001, { rows: [] }, async () => {
    const p = resolvePath(ctx, i.path);
    try { return { rows: parseCsv(await readFile(p, 'utf8')) }; } catch (e) { throw ioErr(5001, 'read', p, e); }
  }),
};

const build: NodeDef = {
  kind: 'path.build', title: 'Build Path', category: 'Files', aliases: ['join path', 'path join', 'append to path'], glyph: 'a/b',
  inputs: [{ id: 'base', label: 'base', type: P }, { id: 'name', label: 'name', type: S }],
  outputs: [{ id: 'path', label: 'path', type: P }], effects: 'pure',
  doc: 'Joins a folder path and a file or folder name into one path, adding the separator where it is needed.',
  evaluate: (i) => ({ path: join(String(i.base), String(i.name)) }),
};

const split: NodeDef = {
  kind: 'path.split', title: 'Split Path', category: 'Files', aliases: ['file name', 'parent folder', 'dirname', 'basename'], glyph: 'a|b',
  inputs: [PATH_IN],
  outputs: [{ id: 'dir', label: 'folder', type: P }, { id: 'name', label: 'name', type: S }], effects: 'pure',
  doc: 'Splits a path into its folder and the last name in it.',
  evaluate: (i) => ({ dir: dirname(String(i.path)), name: basename(String(i.path)) }),
};

export function registerFiles(reg: NodeRegistry): void {
  for (const d of [writeText, readText, appendCsvRow, readCsv, build, split]) reg.register(d);
}

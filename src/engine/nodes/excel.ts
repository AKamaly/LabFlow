// Excel table nodes: open a workbook, write tables and cells, read a range, save, close.
// A workbook is passed between nodes as a handle (text), so wires order the steps.
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import type { NodeContext, NodeDef, NodeRegistry } from '../registry';

interface Entry { wb: ExcelJS.Workbook; path: string }
const open = new Map<string, Entry>();
let counter = 0;

const resolvePath = (ctx: NodeContext, p: string): string => (isAbsolute(p) ? p : join(ctx.programDir, p));

function entry(h: unknown): Entry {
  const e = typeof h === 'string' ? open.get(h) : undefined;
  if (!e) throw new Error('That workbook is not open. Wire the workbook output of Open Workbook into this node.');
  return e;
}

/** 'B3' gives { col: 2, row: 3 } (1-based). */
export function parseCell(ref: string): { col: number; row: number } {
  const m = /^\s*([A-Za-z]{1,3})([1-9][0-9]*)\s*$/.exec(ref);
  if (!m) throw new Error(`"${ref}" is not a cell address. Use a letter and a number, like B3.`);
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col, row: Number(m[2]) };
}

export function parseRange(ref: string): { c1: number; r1: number; c2: number; r2: number } {
  const parts = ref.split(':');
  if (parts.length > 2) throw new Error(`"${ref}" is not a range. Use two cells, like B3:D5.`);
  const a = parseCell(parts[0]);
  const b = parseCell(parts[1] ?? parts[0]);
  return { c1: Math.min(a.col, b.col), r1: Math.min(a.row, b.row), c2: Math.max(a.col, b.col), r2: Math.max(a.row, b.row) };
}

function sheetFor(wb: ExcelJS.Workbook, name: string, create: boolean): ExcelJS.Worksheet {
  const ws = wb.getWorksheet(name);
  if (ws) return ws;
  if (!create) throw new Error(`The workbook has no sheet named "${name}".`);
  return wb.addWorksheet(name);
}

/** Flattens exceljs cell values (formulas, rich text, links, dates) to a plain scalar. */
function plain(v: ExcelJS.CellValue): string | number | boolean {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('result' in v && v.result !== undefined) return plain(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return String(v.error);
    return JSON.stringify(v);
  }
  return v;
}

const asCell = (v: unknown): ExcelJS.CellValue => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  return JSON.stringify(v);
};

const WB: DataType = { k: 'string' };
const wbIn = { id: 'wb', label: 'workbook', type: WB };
const wbOut = { id: 'wb', label: 'workbook', type: WB };
const sheetIn = { id: 'sheet', label: 'sheet', type: { k: 'string' } as DataType, default: 'Sheet1' };

const xlOpen: NodeDef<Record<string, never>> = {
  kind: 'xl.open', title: 'Open Workbook', category: 'Files', aliases: ['excel', 'xlsx', 'spreadsheet', 'open workbook'], glyph: 'XL',
  inputs: [{ id: 'path', label: 'path', type: { k: 'path' } }],
  outputs: [wbOut, { id: 'created', label: 'created', type: { k: 'bool' } }],
  effects: 'io',
  doc: 'Opens an Excel workbook and gives back a handle the other Excel nodes use. If the file does not exist yet, an empty workbook is made, and it is written when you save.',
  async evaluate(i, ctx) {
    const path = resolvePath(ctx, String(i.path ?? ''));
    if (!String(i.path ?? '').trim()) throw new Error('Open Workbook needs a path.');
    const wb = new ExcelJS.Workbook();
    const exists = existsSync(path);
    if (exists) {
      try {
        await wb.xlsx.readFile(path);
      } catch (e) {
        throw new Error(`Could not read "${path}" as an Excel workbook: ${(e as Error).message}`);
      }
    }
    const h = `xl${++counter}`;
    open.set(h, { wb, path });
    return { wb: h, created: !exists };
  },
};

const writeTable: NodeDef<Record<string, never>> = {
  kind: 'xl.writeTable', title: 'Write Table', category: 'Files', aliases: ['excel write table', 'write range', 'sheet write'], glyph: 'XL>',
  inputs: [wbIn, sheetIn,
    { id: 'cell', label: 'top-left cell', type: { k: 'string' }, default: 'A1' },
    { id: 'data', label: 'table', type: { any: true } },
    { id: 'header', label: 'header', type: { k: 'array', of: { k: 'string' } }, optional: true }],
  outputs: [wbOut],
  effects: 'io',
  doc: 'Writes a 2D list into a sheet, with the first value at the top-left cell, like B3. An optional header list goes in bold on the row above the data. The sheet is created if it is missing. Nothing reaches the file until Save Workbook.',
  evaluate(i) {
    const e = entry(i.wb);
    const data = i.data;
    if (!Array.isArray(data) || !data.every(Array.isArray)) throw new Error('Write Table needs a 2D list: a list of rows, each row a list.');
    const ws = sheetFor(e.wb, String(i.sheet ?? 'Sheet1'), true);
    const { col, row } = parseCell(String(i.cell ?? 'A1'));
    let r = row;
    const header = i.header as unknown[] | undefined;
    if (Array.isArray(header) && header.length) {
      header.forEach((h, c) => {
        const cell = ws.getCell(r, col + c);
        cell.value = asCell(h);
        cell.font = { bold: true };
      });
      r++;
    }
    for (const rowData of data as unknown[][]) {
      rowData.forEach((v, c) => {
        ws.getCell(r, col + c).value = asCell(v);
      });
      r++;
    }
    return { wb: i.wb };
  },
};

const writeCell: NodeDef<Record<string, never>> = {
  kind: 'xl.writeCell', title: 'Write Cell', category: 'Files', aliases: ['excel write cell', 'set cell'], glyph: 'XL1',
  inputs: [wbIn, sheetIn, { id: 'cell', label: 'cell', type: { k: 'string' } }, { id: 'value', label: 'value', type: { any: true } }],
  outputs: [wbOut],
  effects: 'io',
  doc: 'Writes one value, a number, text or true/false, into one cell. The sheet is created if it is missing.',
  evaluate(i) {
    const e = entry(i.wb);
    const ws = sheetFor(e.wb, String(i.sheet ?? 'Sheet1'), true);
    const { col, row } = parseCell(String(i.cell));
    ws.getCell(row, col).value = asCell(i.value);
    return { wb: i.wb };
  },
};

const readTable: NodeDef<{ as: 'text' | 'number' }> = {
  kind: 'xl.readTable', title: 'Read Table', category: 'Files', aliases: ['excel read table', 'read range', 'sheet read'], glyph: 'XL<',
  inputs: [wbIn, sheetIn, { id: 'range', label: 'range', type: { k: 'string' }, default: 'A1:A1' }],
  outputs: (c) => [{ id: 'data', label: 'table', type: { k: 'array', of: { k: 'array', of: c.as === 'number' ? { k: 'f64' } : { k: 'string' } } } }],
  config: z.object({ as: z.enum(['text', 'number']).default('text') }),
  effects: 'io',
  doc: 'Reads a range like B3:D5 into a 2D list. Choose text to get every cell as text, or number to get numbers. In number mode an empty cell is NaN, and a cell that holds text is an error that names the cell.',
  evaluate(i, _c, cfg) {
    const e = entry(i.wb);
    const ws = sheetFor(e.wb, String(i.sheet ?? 'Sheet1'), false);
    const { c1, r1, c2, r2 } = parseRange(String(i.range ?? 'A1:A1'));
    const out: (string | number)[][] = [];
    for (let r = r1; r <= r2; r++) {
      const line: (string | number)[] = [];
      for (let c = c1; c <= c2; c++) {
        const v = plain(ws.getCell(r, c).value);
        if (cfg.as === 'number') {
          if (v === '') line.push(NaN);
          else if (typeof v === 'number') line.push(v);
          else if (typeof v === 'boolean') line.push(v ? 1 : 0);
          else {
            const n = Number(v);
            if (!Number.isFinite(n)) throw new Error(`Cell ${ws.getCell(r, c).address} holds "${v}", not a number.`);
            line.push(n);
          }
        } else line.push(typeof v === 'string' ? v : String(v));
      }
      out.push(line);
    }
    return { data: out };
  },
};

const xlSave: NodeDef<Record<string, never>> = {
  kind: 'xl.save', title: 'Save Workbook', category: 'Files', aliases: ['excel save', 'write xlsx'], glyph: 'XL!',
  inputs: [wbIn, { id: 'path', label: 'save as', type: { k: 'path' }, optional: true }],
  outputs: [wbOut, { id: 'path', label: 'path', type: { k: 'path' } }],
  effects: 'io',
  doc: 'Writes the workbook to its file. Wire a path into save as to write to a different file.',
  async evaluate(i, ctx) {
    const e = entry(i.wb);
    const p = typeof i.path === 'string' && i.path.trim() ? resolvePath(ctx, i.path) : e.path;
    try {
      await e.wb.xlsx.writeFile(p);
    } catch (err) {
      throw new Error(`Could not save "${p}": ${(err as Error).message}`);
    }
    return { wb: i.wb, path: p };
  },
};

const xlClose: NodeDef<Record<string, never>> = {
  kind: 'xl.close', title: 'Close Workbook', category: 'Files', aliases: ['excel close'], glyph: 'XLx',
  inputs: [wbIn], outputs: [],
  effects: 'io',
  doc: 'Releases the workbook. Unsaved changes are dropped, so save first.',
  evaluate(i) {
    entry(i.wb);
    open.delete(i.wb as string);
    return {};
  },
};

export function registerExcel(reg: NodeRegistry): void {
  for (const d of [xlOpen, writeTable, writeCell, readTable, xlSave, xlClose]) reg.register(d);
}

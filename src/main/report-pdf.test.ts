import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { printToPdf, type PdfWindow } from './report-pdf';

function fakeWindow(log: string[], failPrint = false): PdfWindow {
  return {
    loadURL: async (u) => { log.push(`load ${decodeURIComponent(u.slice(u.indexOf(',') + 1))}`); },
    webContents: { printToPDF: async (o) => { log.push(`print ${JSON.stringify(o)}`); if (failPrint) throw new Error('boom'); return Buffer.from('%PDF-fake'); } },
    destroy: () => { log.push('destroy'); },
  };
}

describe('printToPdf', () => {
  it('loads the html in a hidden window, prints A4, writes the file and destroys the window', async () => {
    const log: string[] = [];
    const dir = mkdtempSync(join(tmpdir(), 'lf-pdf-'));
    const out = join(dir, 'sub', 'r.pdf');
    await printToPdf('<h1>Ünï</h1>', out, () => fakeWindow(log));
    expect(log[0]).toBe('load <h1>Ünï</h1>');
    expect(log[1]).toContain('"pageSize":"A4"');
    expect(log[2]).toBe('destroy');
    expect(readFileSync(out, 'utf8')).toBe('%PDF-fake');
  });
  it('destroys the window even when printing fails', async () => {
    const log: string[] = [];
    await expect(printToPdf('<p/>', join(tmpdir(), 'x.pdf'), () => fakeWindow(log, true))).rejects.toThrow('boom');
    expect(log.at(-1)).toBe('destroy');
  });
});

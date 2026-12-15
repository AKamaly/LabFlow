import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildDocx } from './docx';
import type { ReportContent } from './model';
import { buildXlsx } from './xlsx';

const content: ReportContent = {
  title: 'Power supply check',
  blocks: [
    { t: 'heading', text: 'Rails' },
    { t: 'text', text: 'Measured on bench 2.' },
    { t: 'measurement', name: '3V3 rail', value: 3.3012, unit: 'V', low: 3.135, high: 3.465, pass: true },
    { t: 'measurement', name: '5V rail', value: 5.4, unit: 'V', low: 4.75, high: 5.25, pass: false },
    { t: 'table', rows: [['a', 'b'], [1, 2]] },
  ],
  verdict: 'FAIL',
  footer: 'Simulated. Values come from the run results.',
};

describe('office report writers', () => {
  it('xlsx report has a Measurements sheet with the row 3.3012 | V | 3.1350 | 3.4650 | PASS', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildXlsx(content)).buffer as ArrayBuffer);
    const ws = wb.getWorksheet('Measurements')!;
    const r = ws.getRow(2);
    expect([r.getCell(1).value, r.getCell(2).value, r.getCell(3).value, r.getCell(4).value, r.getCell(5).value, r.getCell(6).value])
      .toEqual(['3V3 rail', 3.3012, 'V', 3.135, 3.465, 'PASS']);
    expect(r.getCell(4).numFmt).toBe('0.0000');
    expect(ws.getRow(3).getCell(6).value).toBe('FAIL');
    const rep = wb.getWorksheet('Report')!;
    expect(rep.getRow(1).getCell(1).value).toBe('Power supply check');
    const all = rep.getSheetValues().flat().map(String);
    expect(all).toContain('Simulated. Values come from the run results.');
  });
  it('docx contains the verdict paragraph', async () => {
    const zip = await JSZip.loadAsync(await buildDocx(content));
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('Verdict: FAIL');
    expect(xml).toContain('3.3012');
    expect(xml).toContain('Simulated. Values come from the run results.');
    expect(xml).toContain('Rails');
  });
});

// I5: Save Report writes Excel and Word files from the same run values the HTML report uses.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { recordSession } from './session-log';
import { runAsync } from './test-helpers';

let seq = 0;
async function build(runId: string) {
  const report = (await runAsync('rpt.new', { title: 'Rail check' }, {}, { runId, programDir: '/tmp/progs/rail' })).report as string;
  await runAsync('rpt.heading', { report, text: 'Supplies' }, {}, { runId });
  await runAsync('rpt.measurement', { report, name: 'Rail 3V3', value: 3.30123, unit: 'V', low: 3.135, high: 3.465 }, {}, { runId });
  return report;
}

describe('Save Report as xlsx and docx (I5)', () => {
  it('xlsx carries the measured value, limits, verdict and a Simulated footer', async () => {
    const runId = `office-${++seq}`;
    recordSession(runId, 's1', { resource: 'SIM::DMM', idn: 'LabFlow,SIM-DMM,0,1.0', simulated: true });
    const report = await build(runId);
    const d = mkdtempSync(join(tmpdir(), 'lf-rpt-x-'));
    const r = await runAsync('rpt.save', { report, path: 'out.xlsx', format: 'xlsx' }, {}, { runId, programDir: d });
    expect(r.errOut.status).toBe(false);
    expect(r.pass).toBe(true);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(join(d, 'out.xlsx')) as unknown as ArrayBuffer);
    const meas = wb.getWorksheet('Measurements')!;
    const row = meas.getRow(2).values as unknown[];
    expect(row.slice(1)).toEqual(['Rail 3V3', 3.30123, 'V', 3.135, 3.465, 'PASS']);
    const all = JSON.stringify(wb.getWorksheet('Report')!.getSheetValues());
    expect(all).toContain('PASS');
    expect(all).toContain('Simulated');
    expect(all).toContain(runId);
  });

  it('docx carries the title, measurement line and verdict', async () => {
    const runId = `office-${++seq}`;
    const report = await build(runId);
    const d = mkdtempSync(join(tmpdir(), 'lf-rpt-d-'));
    const r = await runAsync('rpt.save', { report, path: 'out.docx', format: 'docx' }, {}, { runId, programDir: d });
    expect(r.errOut.status).toBe(false);
    const xml = await (await JSZip.loadAsync(readFileSync(join(d, 'out.docx')))).file('word/document.xml')!.async('string');
    expect(xml).toContain('Rail check');
    expect(xml).toContain('Rail 3V3');
    expect(xml).toContain('PASS');
  });

  it('an unknown format names all four', async () => {
    const runId = `office-${++seq}`;
    const report = await build(runId);
    const r = await runAsync('rpt.save', { report, path: 'out.txt', format: 'txt' }, {}, { runId, programDir: '/tmp' });
    expect(r.errOut.status).toBe(true);
    expect(String(r.errOut.source)).toContain('html, pdf, xlsx or docx');
  });
});

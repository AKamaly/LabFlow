// Excel report writer (exceljs). A "Report" sheet carries the title, headings, text, tables, verdict and footer.
// A "Measurements" sheet lists every measurement row: Name, Value, Unit, Low, High, Result.
import ExcelJS from 'exceljs';
import { fitWidth, resultWord, type ReportContent } from './model';

const MEAS_HEADER = ['Name', 'Value', 'Unit', 'Low', 'High', 'Result'];
const FOUR = '0.0000';

export async function buildXlsx(content: ReportContent): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'LabFlow';
  const rep = wb.addWorksheet('Report');
  rep.getColumn(1).width = 28;
  const title = rep.addRow([content.title]);
  title.font = { bold: true, size: 16 };
  rep.addRow([]);
  for (const b of content.blocks) {
    if (b.t === 'heading') {
      rep.addRow([]);
      rep.addRow([b.text]).font = { bold: true, size: 13 };
    } else if (b.t === 'text') {
      rep.addRow([b.text]);
    } else if (b.t === 'image') {
      // The picture floats over empty rows reserved for it (20 px each), the caption below.
      const size = fitWidth(b.width, b.height);
      const id = wb.addImage({ buffer: Buffer.from(b.png) as unknown as ExcelJS.Buffer, extension: 'png' });
      const top = rep.rowCount;   // zero-based index of the next row
      rep.addImage(id, { tl: { col: 0, row: top }, ext: size });
      for (let k = 0; k < Math.ceil(size.height / 20); k++) rep.addRow([]);
      if (b.caption) rep.addRow([b.caption]).font = { italic: true };
    } else if (b.t === 'table') {
      b.rows.forEach((r, i) => {
        const row = rep.addRow(r.map((v) => (v === undefined ? null : v)) as ExcelJS.CellValue[]);
        if (i === 0) row.font = { bold: true };
      });
    }
  }
  rep.addRow([]);
  rep.addRow(['Verdict', content.verdict]).font = { bold: true };
  rep.addRow([]);
  rep.addRow([content.footer]).font = { italic: true };

  const meas = wb.addWorksheet('Measurements');
  meas.addRow(MEAS_HEADER).font = { bold: true };
  meas.columns = [{ width: 24 }, { width: 12 }, { width: 8 }, { width: 12 }, { width: 12 }, { width: 10 }];
  for (const b of content.blocks) {
    if (b.t !== 'measurement') continue;
    const row = meas.addRow([b.name, b.value, b.unit, b.low ?? null, b.high ?? null, resultWord(b.pass)]);
    for (const c of [2, 4, 5]) row.getCell(c).numFmt = FOUR;
    row.getCell(6).font = { bold: true, color: { argb: b.pass ? 'FF1B7F3B' : 'FFB3261E' } };
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

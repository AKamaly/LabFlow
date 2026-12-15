// Word report writer (docx). Title, headings, text, tables, one measurements table with PASS/FAIL, the verdict
// paragraph and the footer.
import { Document, HeadingLevel, ImageRun, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import { cellText, fitWidth, fixed4, resultWord, type ReportContent } from './model';

function cell(text: string, bold = false): TableCell {
  return new TableCell({ children: [new Paragraph({ children: [new TextRun({ text, bold })] })] });
}

function table(rows: string[][], headerBold: boolean): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: rows.map((r, i) => new TableRow({ children: r.map((t) => cell(t, headerBold && i === 0)) })),
  });
}

export async function buildDocx(content: ReportContent): Promise<Uint8Array> {
  const children: (Paragraph | Table)[] = [new Paragraph({ text: content.title, heading: HeadingLevel.TITLE })];
  const meas = content.blocks.filter((b) => b.t === 'measurement');
  let measDone = false;
  for (const b of content.blocks) {
    if (b.t === 'heading') children.push(new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_1 }));
    else if (b.t === 'text') children.push(new Paragraph({ text: b.text }));
    else if (b.t === 'image') {
      // An image or graph, at its own size up to the page width, with its caption under it.
      const size = fitWidth(b.width, b.height);
      children.push(new Paragraph({ children: [new ImageRun({ type: 'png', data: b.png, transformation: size, altText: { name: b.caption || 'Image', description: b.caption, title: b.caption } })] }));
      if (b.caption) children.push(new Paragraph({ children: [new TextRun({ text: b.caption, italics: true })] }));
    } else if (b.t === 'table') {
      children.push(table(b.rows.map((r) => r.map(cellText)), true), new Paragraph({ text: '' }));
    } else if (!measDone) {
      measDone = true;
      const rows = [['Name', 'Value', 'Unit', 'Low', 'High', 'Result']];
      for (const m of meas) {
        if (m.t !== 'measurement') continue;
        rows.push([m.name, fixed4(m.value), m.unit, fixed4(m.low), fixed4(m.high), resultWord(m.pass)]);
      }
      children.push(table(rows, true), new Paragraph({ text: '' }));
    }
  }
  children.push(new Paragraph({ children: [new TextRun({ text: `Verdict: ${content.verdict}`, bold: true })] }));
  children.push(new Paragraph({ children: [new TextRun({ text: content.footer, italics: true })] }));
  const doc = new Document({ creator: 'LabFlow', title: content.title, sections: [{ children }] });
  return new Uint8Array(await Packer.toBuffer(doc));
}

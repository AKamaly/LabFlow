// Images and graphs in reports. Each format must carry the picture itself.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { decodePng, encodePng } from '../image/codec';
import { makeImage } from '../image/ops';
import { graphSeries, niceTicks, renderGraphPng, tickText } from '../reports/plot';
import { runAsync } from './test-helpers';

let seq = 0;
const dir = () => mkdtempSync(join(tmpdir(), 'lf-rpt-img-'));

/** A 4 by 3 RGB test image: a red pixel at (1, 1), the rest blue. */
function testImage() {
  const im = makeImage(4, 3, 3);
  for (let p = 0; p < 12; p++) im.data.set([0, 0, 255], p * 3);
  im.data.set([255, 0, 0], (1 * 4 + 1) * 3);
  return im;
}

async function build(runId: string) {
  const report = (await runAsync('rpt.new', { title: 'Scope capture' }, {}, { runId })).report as string;
  const a = await runAsync('rpt.image', { report, image: testImage(), caption: 'Probe point' }, {}, { runId });
  expect(a.errOut.status, a.errOut.source).toBe(false);
  const g = await runAsync('rpt.graph', { report, data: { t0: 0, dt: 0.001, y: [0, 1, 0, -1, 0] }, caption: 'CH1 ripple', width: 320, height: 200 }, {}, { runId });
  expect(g.errOut.status, g.errOut.source).toBe(false);
  await runAsync('rpt.measurement', { report, name: 'Ripple', value: 0.012, unit: 'V', low: 0, high: 0.05 }, {}, { runId });
  return report;
}

const pngsInHtml = (html: string) => [...html.matchAll(/src="data:image\/png;base64,([^"]+)"/g)].map((m) => decodePng(new Uint8Array(Buffer.from(m[1], 'base64'))));

describe('Report Image and Report Graph', () => {
  it('HTML holds both pictures as PNG data, with captions and sizes', async () => {
    const runId = `img-${++seq}`;
    const report = await build(runId);
    const d = dir();
    const r = await runAsync('rpt.save', { report, path: 'r.html' }, {}, { runId, programDir: d });
    expect(r.errOut.status).toBe(false);
    expect(r.pass).toBe(true);
    const html = readFileSync(join(d, 'r.html'), 'utf8');
    const pngs = pngsInHtml(html);
    expect(pngs).toHaveLength(2);
    expect(pngs[0]).toMatchObject({ w: 4, h: 3, channels: 3 });
    expect([...pngs[0].data.subarray((1 * 4 + 1) * 3, (1 * 4 + 1) * 3 + 3)]).toEqual([255, 0, 0]);
    expect(pngs[1]).toMatchObject({ w: 320, h: 200 });
    expect(html).toContain('<figcaption>Probe point</figcaption>');
    expect(html).toContain('<figcaption>CH1 ripple</figcaption>');
    expect(html).toContain('width="320" height="200"');
  });

  it('PDF prints the same HTML, pictures included', async () => {
    const runId = `img-${++seq}`;
    const report = await build(runId);
    let printed = '';
    const ui = { printToPdf: async (html: string) => { printed = html; } } as never;
    const r = await runAsync('rpt.save', { report, path: '/tmp/x.pdf', format: 'pdf' }, {}, { runId, ui });
    expect(r.errOut.status).toBe(false);
    expect(pngsInHtml(printed)).toHaveLength(2);
  });

  it('docx carries both PNGs in word/media and draws them in the document', async () => {
    const runId = `img-${++seq}`;
    const report = await build(runId);
    const d = dir();
    const r = await runAsync('rpt.save', { report, path: 'r.docx', format: 'docx' }, {}, { runId, programDir: d });
    expect(r.errOut.status, r.errOut.source).toBe(false);
    const zip = await JSZip.loadAsync(readFileSync(join(d, 'r.docx')));
    const media = Object.keys(zip.files).filter((f) => f.startsWith('word/media/') && f.endsWith('.png'));
    expect(media).toHaveLength(2);
    const decoded = await Promise.all(media.map(async (m) => decodePng(new Uint8Array(await zip.file(m)!.async('uint8array')))));
    expect(decoded.map((p) => `${p.w}x${p.h}`).sort()).toEqual(['320x200', '4x3']);
    const xml = await zip.file('word/document.xml')!.async('string');
    expect((xml.match(/<w:drawing>/g) ?? []).length).toBe(2);
    expect(xml).toContain('Probe point');
    expect(xml).toContain('CH1 ripple');
    const image = decoded.find((p) => p.w === 4)!;
    expect(Buffer.from(image.data)).toEqual(Buffer.from(testImage().data));
  });

  it('xlsx carries both PNGs on the Report sheet', async () => {
    const runId = `img-${++seq}`;
    const report = await build(runId);
    const d = dir();
    const r = await runAsync('rpt.save', { report, path: 'r.xlsx', format: 'xlsx' }, {}, { runId, programDir: d });
    expect(r.errOut.status, r.errOut.source).toBe(false);
    const bytes = readFileSync(join(d, 'r.xlsx'));
    const zip = await JSZip.loadAsync(bytes);
    const media = Object.keys(zip.files).filter((f) => f.startsWith('xl/media/') && f.endsWith('.png'));
    expect(media).toHaveLength(2);
    const decoded = await Promise.all(media.map(async (m) => decodePng(new Uint8Array(await zip.file(m)!.async('uint8array')))));
    expect(decoded.map((p) => `${p.w}x${p.h}`).sort()).toEqual(['320x200', '4x3']);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    const sheet = wb.getWorksheet('Report')!;
    expect(sheet.getImages()).toHaveLength(2);
    const values = JSON.stringify(sheet.getSheetValues());
    expect(values).toContain('Probe point');
    expect(values).toContain('CH1 ripple');
    // The measurement still lands on its own sheet.
    expect(wb.getWorksheet('Measurements')!.getRow(2).getCell(1).value).toBe('Ripple');
  });

  it('bad inputs are error 5204', async () => {
    const runId = `img-${++seq}`;
    const report = (await runAsync('rpt.new', {}, {}, { runId })).report as string;
    const a = await runAsync('rpt.image', { report, image: { w: 0, h: 0, channels: 3, data: new Uint8Array() } }, {}, { runId });
    expect(a.errOut).toMatchObject({ status: true, code: 5204 });
    const b = await runAsync('rpt.graph', { report, data: 'hello' }, {}, { runId });
    expect(b.errOut).toMatchObject({ status: true, code: 5204 });
    const c = await runAsync('rpt.graph', { report, data: [NaN, NaN] }, {}, { runId });
    expect(c.errOut.source).toContain('no finite values');
  });
});

describe('graph drawing', () => {
  it('reads every graph shape', () => {
    expect(graphSeries([1, 2])).toEqual([{ x: [0, 1], y: [1, 2] }]);
    expect(graphSeries([[1], [2, 3]])).toEqual([{ x: [0], y: [1] }, { x: [0, 1], y: [2, 3] }]);
    expect(graphSeries({ t0: 5, dt: 0.5, y: [1, 2] })).toEqual([{ x: [0, 0.5], y: [1, 2] }]);
    expect(graphSeries([{ t0: 0, dt: 1, y: [1] }, { t0: 0, dt: 1, y: [2] }])).toHaveLength(2);
    expect(graphSeries({ x: [1, 2, 3], y: [4, 5] })).toEqual([{ x: [1, 2], y: [4, 5] }]);
    expect(graphSeries([{ x: [1], y: [2] }, { x: [3], y: [4] }])).toHaveLength(2);
    expect(graphSeries('x')).toBeNull();
    expect(graphSeries([])).toEqual([{ x: [], y: [] }]);   // an empty graph: Report Graph says it has nothing to draw
  });

  it('draws each series in its own colour inside the plot box', () => {
    const { png, width, height } = renderGraphPng([{ x: [0, 1, 2], y: [0, 10, 5] }, { x: [0, 2], y: [10, 0] }], { width: 400, height: 300 });
    const im = decodePng(png);
    expect([im.w, im.h, width, height]).toEqual([400, 300, 400, 300]);
    const count = (rgb: number[]) => {
      let n = 0;
      for (let p = 0; p < im.w * im.h; p++) if (im.data[p * im.channels] === rgb[0] && im.data[p * im.channels + 1] === rgb[1] && im.data[p * im.channels + 2] === rgb[2]) n++;
      return n;
    };
    expect(count([0x1f, 0x5f, 0xbf])).toBeGreaterThan(200);   // first series
    expect(count([0xd9, 0x5f, 0x02])).toBeGreaterThan(200);   // second series
    expect(count([255, 255, 255])).toBeGreaterThan(400 * 300 * 0.5);
  });

  it('picks round tick steps and short labels', () => {
    expect(niceTicks(0, 10)).toEqual({ step: 2, ticks: [0, 2, 4, 6, 8, 10] });
    expect(niceTicks(-1, 1).step).toBe(0.5);
    expect(niceTicks(3, 3).ticks.length).toBeGreaterThan(1);
    expect(tickText(0.25, 0.05)).toBe('0.25');
    expect(tickText(2_000_000, 1_000_000)).toBe('2e+6');
    expect(tickText(4, 2)).toBe('4');
  });

  it('a long series draws without running out of stack', () => {
    const y = Array.from({ length: 300_000 }, (_, k) => Math.sin(k / 1000));
    expect(() => renderGraphPng(graphSeries(y)!)).not.toThrow();
  });

  it('encodePng of the test image is what Report Image stores', () => {
    expect(decodePng(encodePng(testImage()))).toMatchObject({ w: 4, h: 3 });
  });
});

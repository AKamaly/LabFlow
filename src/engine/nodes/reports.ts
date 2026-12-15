// Report nodes. A report is built in memory per run, then saved as one self-contained HTML file or a PDF.
// Error codes: 5201 no measured value, 5202 unknown report, 5203 bad save request, 5204 an image or graph that cannot
// be shown.
// Provenance: a measurement value comes only from a wired run value. A refused value leaves the report unable to pass.
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { ERR_IN, ERR_OUT, NodeError, guarded } from './errflow';
import { version as packageVersion } from '../../../package.json';
import { sessionsOf } from './session-log';
import { buildDocx } from '../reports/docx';
import type { ReportBlock, ReportContent } from '../reports/model';
import { buildXlsx } from '../reports/xlsx';
import { encodePng } from '../image/codec';
import { assertImage } from '../image/ops';
import { graphSeries, renderGraphPng } from '../reports/plot';

/** The LabFlow version for the report footer, read from package.json at build time (the bundler inlines it). */
export const LABFLOW_VERSION: string = packageVersion;

const S = { k: 'string' } as const;
const F = { k: 'f64' } as const;
const REPORT: PortDef = { id: 'report', label: 'report', type: S };
const REPORT_OUT: PortDef = { id: 'report', label: 'report', type: S };

export type Comparison = 'GELE' | 'GE' | 'LE' | 'EQ';
type Item =
  | { t: 'heading'; level: number; text: string }
  | { t: 'text'; text: string }
  | { t: 'measurement'; name: string; line: string; pass: boolean; refused: boolean; value?: number; unit?: string; low?: number | null; high?: number | null }
  | { t: 'table'; columns: string[]; rows: string[][] }
  | { t: 'image'; png: Uint8Array; width: number; height: number; caption: string };
interface Report { id: string; title: string; program: string; items: Item[] }

const reports = new Map<string, Map<string, Report>>();   // runId -> reportId -> report
let counter = 0;

function reportsOf(runId: string): Map<string, Report> {
  let m = reports.get(runId);
  if (!m) {
    reports.set(runId, (m = new Map()));
    if (reports.size > 50) reports.delete(reports.keys().next().value as string);
  }
  return m;
}
function find(runId: string, id: unknown): Report {
  const r = reportsOf(runId).get(String(id));
  if (!r) throw new NodeError(5202, `Unknown report "${String(id)}". Wire the report from New Report.`);
  return r;
}

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const f4 = (x: number): string => x.toFixed(4);

export function checkLimits(value: number, low: number, high: number, cmp: Comparison): boolean {
  switch (cmp) {
    case 'GELE': return value >= low && value <= high;
    case 'GE': return value >= low;
    case 'LE': return value <= high;
    case 'EQ': return value === low;
  }
}
function limitText(low: number, high: number, cmp: Comparison): string {
  switch (cmp) {
    case 'GELE': return `[${f4(low)}, ${f4(high)}]`;
    case 'GE': return `>= ${f4(low)}`;
    case 'LE': return `<= ${f4(high)}`;
    case 'EQ': return `= ${f4(low)}`;
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0');
function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())} UTC`;
}

export interface FooterInfo { runId: string; startMs: number; endMs: number; sessions: { resource: string; idn: string; simulated: boolean }[] }

const CSS = `:root{--bg:#ffffff;--ink:#1b1f24;--muted:#5b6570;--line:#d9dee3;--pass:#1a7f4b;--fail:#b3261e;--warn:#8a5a00;--chip:#f2f4f6}
*{box-sizing:border-box}body{margin:0;padding:32px 40px;background:var(--bg);color:var(--ink);font:14px/1.5 -apple-system,system-ui,"Helvetica Neue",Arial,sans-serif}
h1{font-size:26px;margin:0 0 8px}h2{font-size:19px;margin:24px 0 8px}h3{font-size:15px;margin:18px 0 6px}p{margin:8px 0}
.verdict{display:inline-block;padding:4px 14px;border-radius:6px;font-weight:700;font-size:18px;letter-spacing:.04em}
.verdict.pass{color:var(--pass);border:2px solid var(--pass)}.verdict.fail{color:var(--fail);border:2px solid var(--fail)}.verdict.none{color:var(--muted);border:2px solid var(--line)}
.badge{display:inline-block;margin-left:8px;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600;vertical-align:middle}
.badge.sim{background:#fff4d6;color:var(--warn);border:1px solid var(--warn)}
table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}th{background:var(--chip)}
td.line{font-family:ui-monospace,Menlo,Consolas,monospace;white-space:pre}td.pass{color:var(--pass)}td.fail{color:var(--fail)}
figure{margin:12px 0}figure img{max-width:100%;height:auto;border:1px solid var(--line)}figcaption{color:var(--muted);font-size:13px;margin-top:4px}
footer{margin-top:36px;padding-top:12px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}footer dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 14px;margin:0}footer dt{font-weight:600}footer dd{margin:0}
@media print{body{padding:0}}`;

export function renderReportHtml(r: { title: string; program: string; items: Item[] }, footer: FooterInfo): string {
  const meas = r.items.filter((x): x is Extract<Item, { t: 'measurement' }> => x.t === 'measurement');
  const verdictKnown = meas.length > 0;
  const pass = verdictKnown && meas.every((m) => m.pass && !m.refused);
  const verdict = !verdictKnown ? '<span class="verdict none">NO MEASUREMENTS</span>'
    : `<span class="verdict ${pass ? 'pass' : 'fail'}">${pass ? 'PASS' : 'FAIL'}</span>`;
  const anySim = footer.sessions.some((s) => s.simulated);
  const body: string[] = [];
  let openTable = false;
  const closeTable = () => { if (openTable) { body.push('</table>'); openTable = false; } };
  for (const it of r.items) {
    if (it.t === 'measurement') {
      if (!openTable) { body.push('<table><tr><th>Measurement</th><th>Result</th></tr>'); openTable = true; }
      body.push(`<tr><td>${escapeHtml(it.name)}</td><td class="line ${it.pass ? 'pass' : 'fail'}">${escapeHtml(it.line)}</td></tr>`);
      continue;
    }
    closeTable();
    if (it.t === 'heading') body.push(`<h${it.level}>${escapeHtml(it.text)}</h${it.level}>`);
    else if (it.t === 'text') body.push(`<p>${escapeHtml(it.text).replace(/\n/g, '<br>')}</p>`);
    else if (it.t === 'image') {
      // The PNG is inside the file as a data URL, so the HTML stays one self-contained file (and prints to PDF).
      body.push(`<figure><img src="data:image/png;base64,${Buffer.from(it.png).toString('base64')}" width="${it.width}" height="${it.height}" alt="${escapeHtml(it.caption || 'Image')}">${it.caption ? `<figcaption>${escapeHtml(it.caption)}</figcaption>` : ''}</figure>`);
    }
    else {
      const head = it.columns.length ? `<tr>${it.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr>` : '';
      body.push(`<table>${head}${it.rows.map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</table>`);
    }
  }
  closeTable();
  const sessions = footer.sessions.length
    ? footer.sessions.map((s) => `<dt>Instrument</dt><dd>${escapeHtml(s.resource)}${s.simulated ? ' <span class="badge sim">Simulated</span>' : ''}<br>${escapeHtml(s.idn || 'no *IDN? reply')}</dd>`).join('')
    : '<dt>Instruments</dt><dd>none used</dd>';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(r.title)}</title><style>${CSS}</style></head>
<body>
<h1>${escapeHtml(r.title)}</h1>
<p>${verdict}${anySim ? '<span class="badge sim">Simulated</span>' : ''}</p>
${body.join('\n')}
<footer><dl>
<dt>Program</dt><dd>${escapeHtml(r.program)}</dd>
<dt>Run id</dt><dd>${escapeHtml(footer.runId)}</dd>
<dt>Started</dt><dd>${stamp(footer.startMs)}</dd>
<dt>Ended</dt><dd>${stamp(footer.endMs)}</dd>
<dt>Made with</dt><dd>LabFlow ${LABFLOW_VERSION}</dd>
${sessions}
</dl></footer>
</body></html>
`;
}

/** The Excel and Word content of a report (I5). Every value comes from the run; a refused value stays a text line. */
export function reportContent(r: { title: string; program: string; items: Item[] }, footer: FooterInfo): ReportContent {
  const meas = r.items.filter((x): x is Extract<Item, { t: 'measurement' }> => x.t === 'measurement');
  const verdict = !meas.length ? 'NO MEASUREMENTS' : meas.every((m) => m.pass && !m.refused) ? 'PASS' : 'FAIL';
  const blocks: ReportBlock[] = r.items.map((it): ReportBlock => {
    if (it.t === 'heading') return { t: 'heading', text: it.text };
    if (it.t === 'text') return { t: 'text', text: it.text };
    if (it.t === 'table') return { t: 'table', rows: it.columns.length ? [it.columns, ...it.rows] : it.rows };
    if (it.t === 'image') return { t: 'image', png: it.png, width: it.width, height: it.height, caption: it.caption };
    if (it.refused || it.value === undefined) return { t: 'text', text: it.line };
    return { t: 'measurement', name: it.name, value: it.value, unit: it.unit ?? '', low: it.low, high: it.high, pass: it.pass };
  });
  const sessions = footer.sessions.length
    ? footer.sessions.map((s) => `Instrument ${s.resource}${s.simulated ? ' (Simulated)' : ''}: ${s.idn || 'no *IDN? reply'}`).join('. ')
    : 'Instruments: none used';
  const footerText = `Program ${r.program}. Run id ${footer.runId}. Started ${stamp(footer.startMs)}. Ended ${stamp(footer.endMs)}. Made with LabFlow ${LABFLOW_VERSION}. ${sessions}.`;
  return { title: r.title, blocks, verdict, footer: footerText };
}

const newReport: NodeDef = {
  kind: 'rpt.new', title: 'New Report', category: 'Reports', aliases: ['report', 'create report', 'test report', 'start report'], glyph: 'rpt',
  inputs: [{ id: 'title', label: 'title', type: S, optional: true, default: 'Test report' }, ERR_IN],
  outputs: [REPORT_OUT, ERR_OUT], effects: 'pure',
  doc: 'Starts a report and gives its id. Wire that id through the other report nodes in order, then into Save Report. A report lives for one run.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5203, { report: '' }, () => {
    const id = `report-${++counter}`;
    reportsOf(ctx.runId).set(id, { id, title: String(i.title ?? 'Test report'), program: basename(ctx.programDir) || 'program', items: [] });
    return { report: id };
  }),
};

const heading: NodeDef<{ level: number }> = {
  kind: 'rpt.heading', title: 'Report Heading', category: 'Reports', aliases: ['heading', 'section title', 'report title'], glyph: 'H',
  inputs: [REPORT, { id: 'text', label: 'text', type: S }, ERR_IN],
  outputs: [REPORT_OUT, ERR_OUT], config: z.object({ level: z.number().int().min(2).max(3).default(2) }), effects: 'pure',
  doc: 'Adds a section heading to the report. The level setting is 2 for a section or 3 for a sub-section.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, 5202, { report: String(i.report ?? '') }, () => {
    find(ctx.runId, i.report).items.push({ t: 'heading', level: cfg.level, text: String(i.text) });
    return { report: i.report };
  }),
};

const text: NodeDef = {
  kind: 'rpt.text', title: 'Report Text', category: 'Reports', aliases: ['paragraph', 'note', 'comment', 'report paragraph'], glyph: 'T',
  inputs: [REPORT, { id: 'text', label: 'text', type: S }, ERR_IN],
  outputs: [REPORT_OUT, ERR_OUT], effects: 'pure',
  doc: 'Adds a paragraph of plain text to the report. Line breaks are kept and markup is shown as typed.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5202, { report: String(i.report ?? '') }, () => {
    find(ctx.runId, i.report).items.push({ t: 'text', text: String(i.text) });
    return { report: i.report };
  }),
};

const measurement: NodeDef = {
  kind: 'rpt.measurement', title: 'Report Measurement', category: 'Reports', aliases: ['limit check', 'pass fail', 'measurement', 'check limits', 'verdict'], glyph: 'lim',
  inputs: [REPORT, { id: 'name', label: 'name', type: S }, { id: 'value', label: 'value', type: F },
    { id: 'unit', label: 'unit', type: S, optional: true, default: '' },
    { id: 'low', label: 'low limit', type: F, optional: true, default: 0 },
    { id: 'high', label: 'high limit', type: F, optional: true, default: 0 },
    { id: 'comparison', label: 'comparison', type: S, optional: true, default: 'GELE' }, ERR_IN],
  outputs: [REPORT_OUT, { id: 'pass', label: 'pass', type: { k: 'bool' } }, ERR_OUT], effects: 'pure',
  doc: 'Adds one measured value with its limits and a PASS or FAIL. The comparison is GELE (low <= value <= high), GE (value >= low), LE (value <= high) or EQ (value = low). The value must come from a wired run value: a NaN is refused with error 5201 and the report can then no longer pass. The report verdict is PASS only when every measurement passed.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5203, { report: String(i.report ?? ''), pass: false }, () => {
    const rep = find(ctx.runId, i.report);
    const name = String(i.name);
    const value = Number(i.value);
    const cmp = String(i.comparison ?? 'GELE').toUpperCase() as Comparison;
    if (!['GELE', 'GE', 'LE', 'EQ'].includes(cmp)) throw new NodeError(5203, `Comparison must be GELE, GE, LE or EQ, got "${String(i.comparison)}"`);
    if (Number.isNaN(value)) {
      rep.items.push({ t: 'measurement', name, line: `No measured value for ${name}  FAIL`, pass: false, refused: true });
      throw new NodeError(5201, `No measured value for ${name}`);
    }
    const low = Number(i.low ?? 0), high = Number(i.high ?? 0);
    const pass = checkLimits(value, low, high, cmp);
    const unit = String(i.unit ?? '');
    rep.items.push({ t: 'measurement', name, pass, refused: false, value, unit,
      low: cmp === 'LE' ? null : low, high: cmp === 'GE' ? null : cmp === 'EQ' ? low : high,
      line: `${f4(value)}${unit ? ` ${unit}` : ''}  ${limitText(low, high, cmp)}  ${pass ? 'PASS' : 'FAIL'}` });
    return { report: i.report, pass };
  }),
};

const table: NodeDef = {
  kind: 'rpt.table', title: 'Report Table', category: 'Reports', aliases: ['table', 'grid', 'data table', 'report rows'], glyph: 'tbl',
  inputs: [REPORT, { id: 'rows', label: 'rows', type: { k: 'array', of: { k: 'array', of: S } } },
    { id: 'columns', label: 'columns', type: { k: 'array', of: S }, optional: true, default: [] }, ERR_IN],
  outputs: [REPORT_OUT, ERR_OUT], effects: 'pure',
  doc: 'Adds a table from a list of rows of text cells, with an optional list of column names. Read Text from a CSV file gives the right shape.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5202, { report: String(i.report ?? '') }, () => {
    const rows = ((i.rows as unknown[][]) ?? []).map((r) => r.map(String));
    find(ctx.runId, i.report).items.push({ t: 'table', columns: ((i.columns as unknown[]) ?? []).map(String), rows });
    return { report: i.report };
  }),
};


// ---- Images and graphs ------------------------------------------------------------------------------

const CAPTION: PortDef = { id: 'caption', label: 'caption', type: S, optional: true, default: '' };

const image: NodeDef = {
  kind: 'rpt.image', title: 'Report Image', category: 'Reports', aliases: ['picture', 'photo', 'screenshot', 'add image', 'report picture'], glyph: 'img',
  inputs: [REPORT, { id: 'image', label: 'image', type: { k: 'image' } }, CAPTION, ERR_IN],
  outputs: [REPORT_OUT, ERR_OUT], effects: 'pure',
  doc: 'Adds an image to the report, such as a camera frame or a picture from Read Image, with an optional caption under it. It is stored as a PNG inside the HTML, PDF, Word and Excel files, at its own size (scaled down to fit the page). An empty or damaged image is error 5204.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5204, { report: String(i.report ?? '') }, () => {
    const rep = find(ctx.runId, i.report);
    let png: Uint8Array;
    let im;
    try {
      im = assertImage(i.image);
      if (!im.w || !im.h) throw new Error('The image is empty.');
      png = encodePng(im);
    } catch (e) {
      throw new NodeError(5204, `Report Image: ${(e as Error).message}`);
    }
    rep.items.push({ t: 'image', png, width: im.w, height: im.h, caption: String(i.caption ?? '') });
    return { report: i.report };
  }),
};

const graph: NodeDef = {
  kind: 'rpt.graph', title: 'Report Graph', category: 'Reports', aliases: ['plot', 'chart', 'graph image', 'add graph', 'report chart', 'waveform picture'], glyph: 'plt',
  inputs: [REPORT, { id: 'data', label: 'data', type: { any: true } }, CAPTION,
    { id: 'width', label: 'width', type: F, optional: true, default: 640 }, { id: 'height', label: 'height', type: F, optional: true, default: 360 }, ERR_IN],
  outputs: [REPORT_OUT, ERR_OUT], effects: 'pure',
  doc: 'Draws the wired values as a graph and adds it to the report as a PNG, with an optional caption. Data is what a graph shows: a list of numbers, a list of lists (one line each), a waveform or a list of waveforms (x in seconds from the start), or an XY record {x, y} or a list of them. Lines get distinct colours and, with several, numbered keys. Width and height are in pixels. The values drawn are the run\'s own; data with no finite value, or of another shape, is error 5204.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5204, { report: String(i.report ?? '') }, () => {
    const rep = find(ctx.runId, i.report);
    const series = graphSeries(i.data);
    if (!series) throw new NodeError(5204, 'Report Graph needs a list of numbers, a list of lists, a waveform, a list of waveforms or an XY record {x, y}.');
    let out;
    try {
      out = renderGraphPng(series, { width: Number(i.width ?? 640), height: Number(i.height ?? 360) });
    } catch (e) {
      throw new NodeError(5204, `Report Graph: ${(e as Error).message}`);
    }
    rep.items.push({ t: 'image', png: out.png, width: out.width, height: out.height, caption: String(i.caption ?? '') });
    return { report: i.report };
  }),
};

const save: NodeDef = {
  kind: 'rpt.save', title: 'Save Report', category: 'Reports', aliases: ['export report', 'write report', 'save pdf', 'save html', 'print report'], glyph: 'save',
  inputs: [REPORT, { id: 'path', label: 'path', type: { k: 'path' } }, { id: 'format', label: 'format', type: S, optional: true, default: 'html' }, ERR_IN],
  outputs: [{ id: 'path', label: 'path', type: { k: 'path' } }, { id: 'pass', label: 'pass', type: { k: 'bool' } }, ERR_OUT], effects: 'io',
  doc: 'Writes the report to a file as html, pdf, xlsx (Excel) or docx (Word). The HTML is one self-contained file, with any images and graphs inside it. The footer lists the program, run id, start and end time, the LabFlow version and each instrument session with its *IDN? reply, and marks simulated instruments. The pass output is the overall verdict.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, 5203, { path: '', pass: false }, async () => {
    const rep = find(ctx.runId, i.report);
    const format = String(i.format ?? 'html').toLowerCase();
    if (!['html', 'pdf', 'xlsx', 'docx'].includes(format)) throw new NodeError(5203, `Format must be html, pdf, xlsx or docx, got "${String(i.format)}"`);
    const raw = String(i.path ?? '');
    if (!raw) throw new NodeError(5203, 'Save Report needs a path');
    const abs = isAbsolute(raw) ? raw : resolve(ctx.programDir, raw);
    const info: FooterInfo = { runId: ctx.runId, startMs: ctx.runStartMs, endMs: ctx.clock.now(), sessions: sessionsOf(ctx.runId) };
    const html = renderReportHtml(rep, info);
    if (format === 'pdf') await ctx.ui.printToPdf(html, abs);
    else if (format === 'xlsx' || format === 'docx') {
      const content = reportContent(rep, info);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, format === 'xlsx' ? await buildXlsx(content) : await buildDocx(content));
    } else {
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, html, 'utf8');
    }
    const meas = rep.items.filter((x) => x.t === 'measurement') as Extract<Item, { t: 'measurement' }>[];
    return { path: abs, pass: meas.length > 0 && meas.every((m) => m.pass && !m.refused) };
  }),
};

export function registerReports(reg: NodeRegistry): void {
  for (const d of [newReport, heading, text, measurement, table, image, graph, save]) reg.register(d);
}

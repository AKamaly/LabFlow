import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../registry';
import { LABFLOW_VERSION } from './reports';
import { recordSession } from './session-log';
import { runAsync } from './test-helpers';

let seq = 0;
const rid = () => `rpt-run-${++seq}`;

async function newReport(runId: string, title = 'Rail check') {
  return (await runAsync('rpt.new', { title }, {}, { runId, programDir: '/tmp/progs/rail' })).report as string;
}
const meas = (runId: string, report: string, i: Record<string, unknown>) =>
  runAsync('rpt.measurement', { report, ...i }, {}, { runId });
async function saveHtml(runId: string, report: string, ctx: Record<string, unknown> = {}) {
  const d = mkdtempSync(join(tmpdir(), 'lf-rpt-'));
  const r = await runAsync('rpt.save', { report, path: 'out.html', format: 'html' }, {}, { runId, programDir: d, ...ctx });
  return { r, html: r.errOut.status ? '' : readFileSync(join(d, 'out.html'), 'utf8') };
}

describe('report nodes', () => {
  it('the measurement row reads exactly 3.3012 V  [3.1350, 3.4650]  PASS', async () => {
    const run = rid();
    const rep = await newReport(run);
    const m = await meas(run, rep, { name: 'Rail 3V3', value: 3.30123, unit: 'V', low: 3.135, high: 3.465 });
    expect(m.pass).toBe(true);
    expect(m.errOut.status).toBe(false);
    const { html } = await saveHtml(run, rep);
    expect(html).toContain('3.3012 V  [3.1350, 3.4650]  PASS');
    expect(html).toContain('Rail 3V3');
    expect(html).toContain('<h1>Rail check</h1>');
  });

  it('the verdict is FAIL when any row fails, PASS when all pass', async () => {
    const run = rid();
    const rep = await newReport(run);
    await meas(run, rep, { name: 'a', value: 3.3, unit: 'V', low: 3.1, high: 3.5 });
    let html = (await saveHtml(run, rep)).html;
    expect(html).toContain('class="verdict pass">PASS<');
    const bad = await meas(run, rep, { name: 'b', value: 5.2, unit: 'V', low: 3.1, high: 3.5 });
    expect(bad.pass).toBe(false);
    html = (await saveHtml(run, rep)).html;
    expect(html).toContain('class="verdict fail">FAIL<');
    expect(html).toContain('5.2000 V  [3.1000, 3.5000]  FAIL');
  });

  it('GE, LE and EQ comparisons', async () => {
    const run = rid();
    const rep = await newReport(run);
    expect((await meas(run, rep, { name: 'g', value: 2, low: 2, high: 0, comparison: 'GE' })).pass).toBe(true);
    expect((await meas(run, rep, { name: 'l', value: 2.1, low: 0, high: 2, comparison: 'LE' })).pass).toBe(false);
    expect((await meas(run, rep, { name: 'e', value: 2, low: 2, high: 0, comparison: 'EQ' })).pass).toBe(true);
    const html = (await saveHtml(run, rep)).html;
    expect(html).toContain('2.0000  &gt;= 2.0000  PASS');
    expect(html).toContain('2.1000  &lt;= 2.0000  FAIL');
    expect(html).toContain('2.0000  = 2.0000  PASS');
  });

  it('a NaN value gives error 5201 and the report can no longer pass', async () => {
    const run = rid();
    const rep = await newReport(run);
    await meas(run, rep, { name: 'ok', value: 1, unit: 'V', low: 0, high: 2 });
    const m = await meas(run, rep, { name: 'Vout', value: Number.NaN, unit: 'V', low: 0, high: 2 });
    expect(m.errOut).toEqual({ status: true, code: 5201, source: 'No measured value for Vout' });
    expect(m.pass).toBe(false);
    const html = (await saveHtml(run, rep)).html;
    expect(html).toContain('class="verdict fail">FAIL<');
    expect(html).toContain('No measured value for Vout');
  });

  it('a SIM session shows the Simulated badge and the footer lists resource and IDN', async () => {
    const run = rid();
    const rep = await newReport(run);
    recordSession(run, 's1', { resource: 'SIM::DMM', idn: 'LabFlow,SIM-DMM,0,1.0', simulated: true });
    await meas(run, rep, { name: 'v', value: 3.3, unit: 'V', low: 3, high: 4 });
    const { html } = await saveHtml(run, rep, { clock: new FakeClock(Date.UTC(2026, 11, 14, 9, 30, 0)), runStartMs: Date.UTC(2026, 11, 14, 9, 0, 0) });
    expect(html).toContain('class="badge sim">Simulated<');
    expect(html).toContain('SIM::DMM');
    expect(html).toContain('LabFlow,SIM-DMM,0,1.0');
    expect(html).toContain(run);
    expect(html).toContain('2026-12-14 09:00:00');
    expect(html).toContain('2026-12-14 09:30:00');
    expect(html).toContain('rail');   // program name from its folder
    expect(html).toContain(`LabFlow ${LABFLOW_VERSION}`);
  });

  it('the footer version is the one in package.json', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')) as { version: string };
    expect(LABFLOW_VERSION).toBe(pkg.version);
    expect(LABFLOW_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('no simulated badge for real sessions', async () => {
    const run = rid();
    const rep = await newReport(run);
    recordSession(run, 's1', { resource: 'TCPIP::10.0.0.2::5025::SOCKET', idn: 'ACME,PSU,1,2', simulated: false });
    const { html } = await saveHtml(run, rep);
    expect(html).not.toContain('class="badge sim"');
    expect(html).toContain('ACME,PSU,1,2');
  });

  it('heading, text and table are escaped, and the HTML is a single self-contained file', async () => {
    const run = rid();
    const rep = await newReport(run, 'A <b>title</b>');
    await runAsync('rpt.heading', { report: rep, text: 'Section & more' }, { level: 2 }, { runId: run });
    await runAsync('rpt.text', { report: rep, text: 'line <script>x</script>' }, {}, { runId: run });
    await runAsync('rpt.table', { report: rep, columns: ['a', 'b'], rows: [['1', '2<'], ['3', '4']] }, {}, { runId: run });
    const { html } = await saveHtml(run, rep);
    expect(html).toContain('A &lt;b&gt;title&lt;/b&gt;');
    expect(html).toContain('<h2>Section &amp; more</h2>');
    expect(html).toContain('line &lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('<th>a</th>');
    expect(html).toContain('<td>2&lt;</td>');
    expect(html).not.toMatch(/<script|<link|src=|@import|url\(/);
  });

  it('an unknown report id gives an error; incoming errors pass through', async () => {
    const r = await runAsync('rpt.text', { report: 'nope', text: 'x' }, {}, { runId: rid() });
    expect(r.errOut.status).toBe(true);
    const run = rid();
    const rep = await newReport(run);
    const errIn = { status: true, code: 9, source: 'up' };
    const m = await runAsync('rpt.measurement', { report: rep, name: 'x', value: 1, low: 0, high: 2, errIn }, {}, { runId: run });
    expect(m.errOut).toEqual(errIn);
    expect(m.report).toBe(rep);
  });

  it('pdf saves ask the ui bridge to print the same HTML to the resolved path', async () => {
    const run = rid();
    const rep = await newReport(run);
    await meas(run, rep, { name: 'v', value: 3.3, unit: 'V', low: 3, high: 4 });
    const calls: { html: string; path: string }[] = [];
    const ui = { printToPdf: async (html: string, path: string) => { calls.push({ html, path }); } } as any;
    const r = await runAsync('rpt.save', { report: rep, path: 'r.pdf', format: 'pdf' }, {}, { runId: run, programDir: '/tmp/x', ui });
    expect(r.errOut.status).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe(resolve('/tmp/x', 'r.pdf'));
    expect(calls[0].html).toContain('3.3000 V  [3.0000, 4.0000]  PASS');
  });
});

// End-to-end programs: real ProgramDocs (written as files would be, then parsed by parseProgram) built from
// real node kinds, compiled by the real compiler and run by the real scheduler with the real node catalog.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseProgram } from '../shared/model/schema';
import type { Diagram, DiagramNode, Frame, PanelItem, ProgramDoc, Wire } from '../shared/model/types';
import type { DataType } from '../shared/types/datatype';
import { compile } from './compile';
import type { RunResult } from './contracts';
import { hostDeps } from './host-deps';
import { run } from './scheduler';
import { memIO, type MemIO } from './test-fixtures';

const deps = hostDeps();
const reg = deps.registry;

// ---- Building program files ----------------------------------------------------------

const F64: DataType = { k: 'f64' };
const I32: DataType = { k: 'i32' };
const STR: DataType = { k: 'string' };
const BOOL: DataType = { k: 'bool' };

const item = (id: string, role: 'control' | 'indicator', kind: PanelItem['kind'], type: DataType, value: unknown,
  props: Record<string, unknown> = {}): PanelItem =>
  ({ id, kind, role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props });

const node = (id: string, kind: string, config: Record<string, unknown> = {}, x = 0, y = 0, frames?: Frame[]): DiagramNode =>
  (frames ? { id, kind, x, y, config, frames } : { id, kind, x, y, config });
const term = (itemId: string, x = 0, y = 0): DiagramNode => node(itemId, 'terminal', { item: itemId }, x, y);
const konst = (id: string, type: DataType, value: unknown, x = 0, y = 0): DiagramNode => node(id, 'const', { type, value }, x, y);

let wireSeq = 0;
/** 'node.port' -> 'node.port'; the port part may hold dots or colons (`@in.sr:sum`). */
function wire(from: string, to: string): Wire {
  const split = (s: string) => {
    const k = s.indexOf('.');
    return { node: s.slice(0, k), port: s.slice(k + 1) };
  };
  return { id: `w${++wireSeq}`, from: split(from), to: split(to) };
}
const diagram = (nodes: DiagramNode[], wires: Wire[]): Diagram => ({ nodes, wires, notes: [] });

/** A program as it is saved to disk, read back through the file parser. */
function program(name: string, items: PanelItem[], d: Diagram, connector = { inputs: [] as string[], outputs: [] as string[] }): ProgramDoc {
  const doc: ProgramDoc = { format: 'labflow.program', version: 1, id: `e2e-${name}`, name, description: '',
    panel: { width: 800, height: 600, items }, diagram: d, connector, icon: { text: name.slice(0, 3), glyph: 'none' } };
  const parsed = parseProgram(JSON.stringify(doc, null, 2));
  if (!parsed.ok) throw new Error(`${name}: ${parsed.error}`);
  return parsed.doc;
}

async function runProgram(doc: ProgramDoc, opts: { controls?: Record<string, unknown>; io?: MemIO; dir?: string } = {}):
  Promise<{ result: RunResult; io: MemIO }> {
  const path = `${opts.dir ?? '/e2e'}/${doc.name}.lfp`;
  const c = compile(path, (p) => (p === path ? doc : undefined), reg);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const io = opts.io ?? memIO(opts.controls ?? {});
  const result = await run(c.graph, io, `e2e-${doc.name}-${++wireSeq}`).done;
  return { result, io };
}

// ---- (a) sine -> stats -> indicators -------------------------------------------------

describe('e2e (a): sine wave statistics', () => {
  const doc = program('SineStats',
    [item('rms', 'indicator', 'numeric', F64, 0), item('pp', 'indicator', 'numeric', F64, 0), item('mean', 'indicator', 'numeric', F64, 0)],
    diagram([
      konst('freq', F64, 50), konst('amp', F64, 2), konst('n', F64, 1000), konst('fs', F64, 10000),
      node('sine', 'sig.sine', {}, 100, 0), node('stats', 'sig.stats', {}, 200, 0),
      term('rms', 300, 0), term('pp', 300, 40), term('mean', 300, 80),
    ], [
      wire('freq.value', 'sine.freq'), wire('amp.value', 'sine.amp'), wire('n.value', 'sine.n'), wire('fs.value', 'sine.fs'),
      wire('sine.wave', 'stats.signal'), wire('stats.rms', 'rms.value'), wire('stats.pp', 'pp.value'), wire('stats.mean', 'mean.value'),
    ]));

  it('gives the RMS, peak to peak and mean of 5 whole periods', async () => {
    const { result, io } = await runProgram(doc);
    expect(result.status).toBe('ok');
    expect(io.indicator('rms') as number).toBeCloseTo(2 / Math.SQRT2, 6);
    expect(io.indicator('pp') as number).toBeCloseTo(4, 2);
    expect(io.indicator('mean') as number).toBeCloseTo(0, 9);
  });
});

// ---- (b) For loop with a shift register ----------------------------------------------

describe('e2e (b): For loop summing with a shift register', () => {
  const doc = program('ForSum',
    [item('sum', 'indicator', 'numeric', F64, 0), item('squares', 'indicator', 'array', { k: 'array', of: I32 }, [])],
    diagram([
      konst('count', I32, 10), konst('zero', F64, 0),
      node('loop', 'loop.for', {
        tunnels: [{ id: 'sq', dir: 'out', mode: 'index' }],
        shifts: [{ id: 'sum', type: F64 }],
      }, 100, 0, [{ id: 'f0', diagram: diagram([
        node('add', 'num.add', {}, 10, 0), node('mul', 'num.mul', {}, 10, 40),
      ], [
        wire('@in.sr:sum', 'add.a'), wire('@in.i', 'add.b'), wire('add.value', '@out.sr:sum'),
        wire('@in.i', 'mul.a'), wire('@in.i', 'mul.b'), wire('mul.value', '@out.tun:sq'),
      ]) }]),
      term('sum', 300, 0), term('squares', 300, 40),
    ], [
      wire('count.value', 'loop.count'), wire('zero.value', 'loop.sr:sum'),
      wire('loop.sr:sum', 'sum.value'), wire('loop.tun:sq', 'squares.value'),
    ]));

  it('sums i over 10 iterations and collects i*i', async () => {
    const { result, io } = await runProgram(doc);
    expect(result.status).toBe('ok');
    expect(io.indicator('sum')).toBe(45);
    expect(io.indicator('squares')).toEqual([0, 1, 4, 9, 16, 25, 36, 49, 64, 81]);
  });
});

// ---- (c) Case on an enum -------------------------------------------------------------

describe('e2e (c): Case on an enum', () => {
  const MODE: DataType = { k: 'enum', items: ['Off', 'Low', 'High'] };
  const frame = (id: string, match: string[], text: string, volts: number, isDefault = false): Frame => ({
    id, match, ...(isDefault ? { isDefault } : {}), diagram: diagram([konst('t', STR, text), konst('v', F64, volts)],
      [wire('t.value', '@out.tun:label'), wire('v.value', '@out.tun:volts')]),
  });
  const doc = program('EnumCase',
    [item('mode', 'control', 'enum', MODE, 0, { items: MODE.items }), item('label', 'indicator', 'text', STR, ''),
      item('volts', 'indicator', 'numeric', F64, 0), item('on', 'indicator', 'led', BOOL, false)],
    diagram([
      term('mode', 0, 0),
      node('case', 'case', { tunnels: [{ id: 'label', dir: 'out' }, { id: 'volts', dir: 'out' }] }, 100, 0, [
        frame('f0', ['Off'], 'standby', 0), frame('f1', ['Low'], 'low range', 1.5), frame('f2', ['High'], 'high range', 12),
      ]),
      konst('zero', F64, 0), node('gt', 'cmp.gt', {}, 200, 40),
      term('label', 300, 0), term('volts', 300, 40), term('on', 300, 80),
    ], [
      wire('mode.value', 'case.select'), wire('case.tun:label', 'label.value'), wire('case.tun:volts', 'volts.value'),
      wire('case.tun:volts', 'gt.a'), wire('zero.value', 'gt.b'), wire('gt.value', 'on.value'),
    ]));

  it('runs the frame for each enum item', async () => {
    const seen: unknown[][] = [];
    for (const mode of [0, 1, 2]) {
      const { result, io } = await runProgram(doc, { controls: { mode } });
      expect(result.status).toBe('ok');
      seen.push([io.indicator('label'), io.indicator('volts'), io.indicator('on')]);
    }
    expect(seen).toEqual([['standby', 0, false], ['low range', 1.5, true], ['high range', 12, true]]);
  });
});

// ---- (d) DSP low-pass on a waveform --------------------------------------------------

describe('e2e (d): Butterworth low-pass on waveforms', () => {
  const doc = program('LowPass',
    [item('passRms', 'indicator', 'numeric', F64, 0), item('stopRms', 'indicator', 'numeric', F64, 0)],
    diagram([
      konst('n', F64, 4800), konst('fs', F64, 48000), konst('fLow', F64, 100), konst('fHigh', F64, 10000),
      node('sLow', 'sig.sine', {}, 100, 0), node('sHigh', 'sig.sine', {}, 100, 80),
      node('lpA', 'dsp.butterworth', { type: 'low', order: 4, cutoff: 1000 }, 200, 0),
      node('lpB', 'dsp.butterworth', { type: 'low', order: 4, cutoff: 1000 }, 200, 80),
      node('stA', 'sig.stats', {}, 300, 0), node('stB', 'sig.stats', {}, 300, 80),
      term('passRms', 400, 0), term('stopRms', 400, 80),
    ], [
      wire('n.value', 'sLow.n'), wire('fs.value', 'sLow.fs'), wire('fLow.value', 'sLow.freq'),
      wire('n.value', 'sHigh.n'), wire('fs.value', 'sHigh.fs'), wire('fHigh.value', 'sHigh.freq'),
      wire('sLow.wave', 'lpA.x'), wire('sHigh.wave', 'lpB.x'), wire('lpA.y', 'stA.signal'), wire('lpB.y', 'stB.signal'),
      wire('stA.rms', 'passRms.value'), wire('stB.rms', 'stopRms.value'),
    ]));

  it('passes 100 Hz and stops 10 kHz with a 1 kHz cutoff', async () => {
    const { result, io } = await runProgram(doc);
    expect(result.status).toBe('ok');
    expect(Math.abs((io.indicator('passRms') as number) - Math.SQRT1_2)).toBeLessThan(0.02);
    expect(io.indicator('stopRms') as number).toBeLessThan(0.005);
  });
});

// ---- (e) Instrument session through the real SessionPool -----------------------------

describe('e2e (e): SIM::DMM through the real SessionPool', () => {
  const doc = program('DmmRead',
    [item('meter', 'control', 'resource', STR, 'Meter'), item('volts', 'indicator', 'numeric', F64, 0),
      item('idn', 'indicator', 'text', STR, ''), item('err', 'indicator', 'errorBox', { k: 'error' }, { status: false, code: 0, source: '' })],
    diagram([
      term('meter', 0, 0), konst('idnCmd', STR, '*IDN?'), konst('measCmd', STR, 'MEAS:VOLT:DC?'),
      node('open', 'instr.open', {}, 100, 0), node('id', 'instr.query', {}, 200, 0), node('meas', 'instr.queryNumber', {}, 300, 0),
      node('close', 'instr.close', {}, 400, 0),
      term('idn', 500, 0), term('volts', 500, 40), term('err', 500, 80),
    ], [
      wire('meter.value', 'open.resource'), wire('open.session', 'id.session'), wire('idnCmd.value', 'id.command'),
      wire('open.errOut', 'id.errIn'), wire('id.session', 'meas.session'), wire('measCmd.value', 'meas.command'),
      wire('id.errOut', 'meas.errIn'), wire('meas.session', 'close.session'), wire('meas.errOut', 'close.errorIn'),
      wire('id.text', 'idn.value'), wire('meas.value', 'volts.value'), wire('close.errOut', 'err.value'),
    ]));

  it('opens the project alias, queries, reads a number near 3.3 V and closes the session', async () => {
    const pool = deps.sessions({ Meter: 'SIM::DMM' });
    const io = memIO();
    io.sessions = pool;
    const { result } = await runProgram(doc, { io });
    expect(result.status).toBe('ok');
    expect(io.indicator('err')).toEqual({ status: false, code: 0, source: '' });
    expect(io.indicator('idn')).toMatch(/DMM/);
    expect(Math.abs((io.indicator('volts') as number) - 3.3)).toBeLessThan(0.01);
    // The session was closed by Close Instrument, so it can no longer be used.
    await expect(pool.query('s1', '*IDN?', new AbortController().signal)).rejects.toThrow();
    await pool.closeAll();
  });
});

// ---- (f) Report with a limit check saved as HTML -------------------------------------

describe('e2e (f): report with a measurement saved as HTML', () => {
  const dir = mkdtempSync(join(tmpdir(), 'labflow-e2e-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const doc = program('LimitReport',
    [item('pass', 'indicator', 'led', BOOL, false), item('saved', 'indicator', 'path', { k: 'path' }, ''),
      item('err', 'indicator', 'errorBox', { k: 'error' }, { status: false, code: 0, source: '' })],
    diagram([
      konst('res', STR, 'SIM::DMM'), konst('cmd', STR, 'MEAS:VOLT:DC?'), konst('title', STR, 'Rail check'),
      konst('name', STR, 'Vout'), konst('unit', STR, 'V'), konst('lo', F64, 3.135), konst('hi', F64, 3.465),
      konst('file', { k: 'path' }, 'out/report.html'),
      node('open', 'instr.open', {}, 100, 0), node('meas', 'instr.queryNumber', {}, 200, 0), node('close', 'instr.close', {}, 300, 0),
      node('new', 'rpt.new', {}, 100, 100), node('m', 'rpt.measurement', {}, 300, 100), node('save', 'rpt.save', {}, 400, 100),
      term('pass', 500, 0), term('saved', 500, 40), term('err', 500, 80),
    ], [
      wire('res.value', 'open.resource'), wire('open.session', 'meas.session'), wire('cmd.value', 'meas.command'),
      wire('open.errOut', 'meas.errIn'), wire('meas.session', 'close.session'), wire('meas.errOut', 'close.errorIn'),
      wire('title.value', 'new.title'), wire('new.report', 'm.report'), wire('name.value', 'm.name'), wire('meas.value', 'm.value'),
      wire('unit.value', 'm.unit'), wire('lo.value', 'm.low'), wire('hi.value', 'm.high'), wire('new.errOut', 'm.errIn'),
      wire('m.report', 'save.report'), wire('file.value', 'save.path'), wire('m.errOut', 'save.errIn'),
      wire('save.pass', 'pass.value'), wire('save.path', 'saved.value'), wire('save.errOut', 'err.value'),
    ]));

  it('writes an HTML report with the verdict, the measured row and the simulated source', async () => {
    const pool = deps.sessions({});
    const io = memIO();
    io.sessions = pool;
    const { result } = await runProgram(doc, { io, dir });
    await pool.closeAll();
    expect(result.status).toBe('ok');
    expect(io.indicator('err')).toEqual({ status: false, code: 0, source: '' });
    expect(io.indicator('pass')).toBe(true);
    expect(io.indicator('saved')).toBe(join(dir, 'out/report.html'));
    const html = readFileSync(join(dir, 'out/report.html'), 'utf8');
    expect(html).toContain('Rail check');
    expect(html).toContain('Vout');
    expect(html).toMatch(/3\.\d{4} V\s+\[3\.1350, 3\.4650\]\s+PASS/);
    expect(html).toContain('Simulated');   // provenance: a SIM:: session is labelled
  });
});

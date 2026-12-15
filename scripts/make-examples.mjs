// Writes examples/*.lfp and examples/index.json. The examples are real ProgramDocs that use real node kinds;
// src/shared/help/examples.test.ts compiles every one of them with the real compiler.
//
// Run: node scripts/make-examples.mjs
import { mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'examples');
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (f.endsWith('.lfp') || f === 'index.json' || f === 'sensor-classes') rmSync(join(out, f), { recursive: true });

const F = { k: 'f64' }, I = { k: 'i32' }, S = { k: 'string' }, B = { k: 'bool' }, WF = { k: 'waveform' }, P = { k: 'path' };
const IMG = { k: 'image' }, SESSION = { k: 'session' }, ERR = { k: 'error' };
const arr = (of) => ({ k: 'array', of });

class Diagram {
  constructor() { this.nodes = []; this.wires = []; this.n = 0; }
  node(id, kind, x, y, config = {}, extra = {}) { this.nodes.push({ id, kind, x, y, config, ...extra }); return this; }
  const(id, type, value, x, y) { return this.node(id, 'const', x, y, { type, value }); }
  wire(from, to) {
    const [fn, fp] = from.split('.'); const [tn, tp] = to.split('.');
    this.wires.push({ id: `w${++this.n}`, from: { node: fn, port: fp }, to: { node: tn, port: tp } });
    return this;
  }
  structure(id, kind, x, y, w, h, config, frames) {
    return this.node(id, kind, x, y, { tunnels: [], shifts: [], ...config }, {
      w, h, frames: frames.map((f) => ({ id: f.id, ...(f.match ? { match: f.match } : {}), ...(f.isDefault ? { isDefault: true } : {}),
        ...(f.events ? { events: f.events } : {}), ...(f.isTimeout ? { isTimeout: true } : {}),
        diagram: f.diagram.json() })),
    });
  }
  json() { return { nodes: this.nodes, wires: this.wires, notes: [] }; }
}

class Program extends Diagram {
  constructor(name, description, glyph = 'none') {
    super();
    this.name = name; this.description = description; this.glyph = glyph; this.items = []; this.slot = 0;
  }
  item(role, kind, id, label, type, value, x, y, props = {}, size = {}) {
    const col = Math.floor(this.slot / 6), row = this.slot % 6;
    this.slot++;
    this.items.push({ id, kind, role, label, showLabel: true, x: 40 + col * 280, y: 40 + row * 64, w: size.w ?? 112, h: size.h ?? 28, type, value, props });
    return x === null ? this : this.node(id, 'terminal', x, y, { item: id });
  }
  control(id, label, type, value, x, y, o = {}) {
    // x = null: the panel item only. Its terminal is placed inside a frame (an event frame reads its button there).
    return this.item('control', o.kind ?? (type.k === 'bool' ? 'toggle' : type.k === 'string' ? 'text' : 'numeric'), id, label, type, value, x, y, o.props, o.size);
  }
  indicator(id, label, type, x, y, o = {}) {
    const kind = o.kind ?? (type.k === 'bool' ? 'led' : type.k === 'string' ? 'text' : 'numeric');
    const empty = type.k === 'bool' ? false : type.k === 'string' || type.k === 'path' ? '' : type.k === 'array' ? [] : type.k === 'waveform' ? { t0: 0, dt: 1, y: [] } : 0;
    return this.item('indicator', kind, id, label, type, empty, x, y, o.props, o.size);
  }
  doc(id) {
    const ins = this.items.filter((i) => i.role === 'control').map((i) => i.id);
    const outs = this.items.filter((i) => i.role === 'indicator').map((i) => i.id);
    return {
      format: 'labflow.program', version: 1, id, name: this.name, description: this.description,
      panel: { width: 800, height: 480, items: this.items }, diagram: this.json(),
      connector: { inputs: ins, outputs: outs }, icon: { text: this.name.slice(0, 12), glyph: this.glyph },
      ...(this.reentrancy ? { reentrancy: this.reentrancy } : {}),
    };
  }
}

const examples = [];
function add(file, title, tags, description, prog) {
  examples.push({ path: file, title, tags, description });
  writeFileSync(join(out, file), JSON.stringify(prog.doc(`example-${file.replace(/\.lfp$/, '')}`), null, 2) + '\n');
}
const frame = (id, d, extra = {}) => ({ id, diagram: d, ...extra });

// 1. Add two numbers
add('add-two-numbers.lfp', 'Add two numbers', ['basics'], 'Two number controls feed an Add node and the sum shows on an indicator. The smallest complete program.',
  new Program('Add Two Numbers', 'Adds two numbers.')
    .control('a', 'A', F, 2, 40, 40).control('b', 'B', F, 3, 40, 120).node('add', 'num.add', 240, 72).indicator('sum', 'Sum', F, 440, 72)
    .wire('a.value', 'add.a').wire('b.value', 'add.b').wire('add.value', 'sum.value'));

// 2. Temperature convert
add('temperature-convert.lfp', 'Celsius to Fahrenheit', ['basics', 'math'], 'Multiplies by 1.8 and adds 32. Shows constants on the diagram and a number indicator with a unit.',
  new Program('Celsius To F', 'Converts a temperature.')
    .control('c', 'Celsius', F, 25, 40, 40, { props: { unit: 'C' } }).const('k1', F, 1.8, 40, 120).const('k2', F, 32, 240, 150)
    .node('mul', 'num.mul', 200, 64).node('add', 'num.add', 360, 80).indicator('f', 'Fahrenheit', F, 520, 80, { props: { unit: 'F' } })
    .wire('c.value', 'mul.a').wire('k1.value', 'mul.b').wire('mul.value', 'add.a').wire('k2.value', 'add.b').wire('add.value', 'f.value'));

// 3. List statistics
add('list-statistics.lfp', 'List statistics', ['basics', 'lists', 'math'], 'A constant list of readings goes through Sum, Mean, Standard Deviation and Min and Max.',
  new Program('List Statistics', 'Summarises a list of readings.')
    .const('data', arr(F), [3.3, 3.31, 3.29, 3.32, 3.28], 40, 120)
    .node('sum', 'arr.sum', 220, 40).node('mean', 'arr.mean', 220, 120).node('sd', 'arr.stdev', 220, 200).node('mm', 'arr.minMax', 220, 280)
    .indicator('osum', 'Sum', F, 400, 40).indicator('omean', 'Mean', F, 400, 120).indicator('osd', 'Std dev', F, 400, 200)
    .indicator('omin', 'Min', F, 400, 280).indicator('omax', 'Max', F, 400, 340)
    .wire('data.value', 'sum.arr').wire('data.value', 'mean.arr').wire('data.value', 'sd.arr').wire('data.value', 'mm.arr')
    .wire('sum.value', 'osum.value').wire('mean.value', 'omean.value').wire('sd.value', 'osd.value')
    .wire('mm.min', 'omin.value').wire('mm.max', 'omax.value'));

// 4. For loop sum with a shift register
{
  const body = new Diagram().node('inc', 'num.inc', 80, 56).node('add', 'num.add', 220, 96)
    .wire('@in.i', 'inc.x').wire('inc.value', 'add.a').wire('@in.sr:s1', 'add.b').wire('add.value', '@out.sr:s1');
  const p = new Program('Sum To N', 'Adds 1 to n with a For Loop and a shift register.', 'loop')
    .control('n', 'N', I, 10, 40, 40).const('zero', F, 0, 40, 200)
    .structure('L', 'loop.for', 160, 24, 360, 220, { shifts: [{ id: 's1', type: F }] }, [frame('f0', body)])
    .indicator('total', 'Total', F, 600, 120)
    .wire('n.value', 'L.count').wire('zero.value', 'L.sr:s1').wire('L.sr:s1', 'total.value');
  add('for-loop-sum.lfp', 'For Loop with a shift register', ['structures', 'loops'], 'Adds 1 to N using a For Loop. The shift register carries the running total from one pass to the next.', p);
}

// 5. While loop until a limit
{
  const body = new Diagram().node('inc', 'num.inc', 60, 56).node('ge', 'cmp.ge', 200, 120)
    .wire('@in.sr:s1', 'inc.x').wire('inc.value', '@out.sr:s1').wire('inc.value', 'ge.a').wire('@in.tun:t1', 'ge.b').wire('ge.value', '@out.stop');
  const p = new Program('Count To Limit', 'Counts up until a limit.', 'loop')
    .control('limit', 'Limit', I, 10, 40, 40).const('zero', I, 0, 40, 200)
    .structure('L', 'loop.while', 160, 24, 400, 240, { stopWhen: 'true', shifts: [{ id: 's1', type: I }], tunnels: [{ id: 't1', dir: 'in', mode: 'value' }] }, [frame('f0', body)])
    .indicator('count', 'Count', I, 640, 120)
    .wire('limit.value', 'L.tun:t1').wire('zero.value', 'L.sr:s1').wire('L.sr:s1', 'count.value');
  add('while-until-limit.lfp', 'While Loop until a limit', ['structures', 'loops'], 'Counts up on every pass and stops when the count reaches the limit. Shows the stop condition and an input tunnel.', p);
}

// 6. Case structure pass or fail
{
  const pass = new Diagram().const('t', S, 'PASS', 80, 56).wire('t.value', '@out.tun:t1');
  const fail = new Diagram().const('t', S, 'FAIL', 80, 56).wire('t.value', '@out.tun:t1');
  const p = new Program('Pass Or Fail', 'Judges a reading against a limit.', 'check')
    .control('v', 'Reading', F, 3.28, 40, 40).control('lim', 'Upper limit', F, 3.4, 40, 120).node('le', 'cmp.le', 220, 80)
    .structure('K', 'case', 360, 40, 240, 140, { tunnels: [{ id: 't1', dir: 'out', mode: 'value' }] },
      [frame('f0', pass, { match: ['true'] }), frame('f1', fail, { match: ['false'], isDefault: true })])
    .indicator('verdict', 'Verdict', S, 680, 80)
    .wire('v.value', 'le.a').wire('lim.value', 'le.b').wire('le.value', 'K.select').wire('K.tun:t1', 'verdict.value');
  add('case-pass-fail.lfp', 'Case: pass or fail', ['structures', 'case'], 'A comparison picks which frame of a Case runs. Each frame writes its own verdict text to an output tunnel.', p);
}

// 7. State machine
{
  // States: 0 idle, 1 measure, 2 report. The case writes the next state and a status line.
  const mk = (next, text) => new Diagram().const('n', I, next, 60, 40).const('s', S, text, 60, 110).wire('n.value', '@out.tun:next').wire('s.value', '@out.tun:status');
  const body = new Diagram()
    .structure('K', 'case', 80, 40, 320, 180,
      { tunnels: [{ id: 'next', dir: 'out', mode: 'value' }, { id: 'status', dir: 'out', mode: 'value' }] },
      [frame('f0', mk(1, 'Idle'), { match: ['0'] }), frame('f1', mk(2, 'Measuring'), { match: ['1'] }), frame('f2', mk(3, 'Reporting'), { match: ['2'] }),
        frame('f3', mk(4, 'Done'), { match: ['3'], isDefault: true })])
    .node('ge', 'cmp.ge', 480, 160).const('stopAt', I, 4, 400, 260).node('wait', 'time.wait', 480, 40).const('ms', F, 50, 400, 40)
    .wire('@in.sr:state', 'K.select').wire('K.tun:next', '@out.sr:state').wire('K.tun:next', 'ge.a').wire('stopAt.value', 'ge.b')
    .wire('ge.value', '@out.stop').wire('K.tun:status', '@out.tun:last')
    .wire('ms.value', 'wait.ms');
  const p = new Program('State Machine', 'Steps through Idle, Measure and Report.', 'loop')
    .const('s0', I, 0, 40, 60)
    .structure('L', 'loop.while', 160, 24, 560, 280, { stopWhen: 'true', shifts: [{ id: 'state', type: I }], tunnels: [{ id: 'last', dir: 'out', mode: 'last' }] }, [frame('f0', body)])
    .indicator('status', 'Last status', S, 800, 120)
    .wire('s0.value', 'L.sr:state').wire('L.tun:last', 'status.value');
  add('state-machine.lfp', 'State machine', ['structures', 'patterns', 'case'], 'A While Loop carries the current state in a shift register. A Case picks what to do and writes the next state, until the Done state stops the loop.', p);
}

// 8. Text format
add('format-message.lfp', 'Format a message', ['basics', 'text'], 'Builds a sentence from a number using Format Text and joins it with a prefix.',
  new Program('Format Message', 'Formats a reading as text.')
    .control('v', 'Voltage', F, 3.314, 40, 40).node('fmt', 'str.format', 200, 40, { pattern: 'Vout = %.2f V' }).const('pre', S, 'Result: ', 200, 140)
    .node('cat', 'str.concat', 380, 80).indicator('msg', 'Message', S, 540, 80, { size: { w: 240, h: 28 } })
    .wire('v.value', 'fmt.in0').wire('pre.value', 'cat.in0').wire('fmt.value', 'cat.in1').wire('cat.value', 'msg.value'));

// 9. CSV write and read
add('csv-write-read.lfp', 'Write and read a CSV file', ['files', 'data'], 'Appends a header and a row to a CSV file, then reads the file back as a table of text.',
  new Program('CSV Round Trip', 'Writes a CSV row and reads it back.', 'file')
    .control('path', 'File', P, '/tmp/labflow-example.csv', 40, 40, { kind: 'path', props: { mode: 'save' }, size: { w: 240, h: 28 } })
    .const('hdr', arr(S), ['time', 'volts'], 40, 120).const('row', arr(S), ['0', '3.30'], 40, 200)
    .node('app', 'file.appendCsvRow', 260, 80).node('rd', 'file.readCsv', 460, 80).indicator('rows', 'Rows', arr(arr(S)), 640, 80, { kind: 'table', size: { w: 240, h: 100 } })
    .wire('path.value', 'app.path').wire('row.value', 'app.values').wire('hdr.value', 'app.header').wire('app.path', 'rd.path').wire('rd.rows', 'rows.value'));

// 10. DMM chart (simulated)
{
  const body = new Diagram().node('q', 'instr.queryNumber', 80, 40).const('cmd', S, 'MEAS:VOLT:DC?', 20, 160).node('w', 'time.wait', 260, 160).const('ms', F, 100, 180, 220)
    .wire('@in.tun:s', 'q.session').wire('cmd.value', 'q.command').wire('q.session', '@out.tun:s2').wire('q.value', '@out.tun:v').wire('ms.value', 'w.ms');
  const p = new Program('DMM Chart', 'Reads a simulated multimeter into a chart.', 'meter')
    .const('res', S, 'SIM::DMM', 40, 40).node('open', 'instr.open', 200, 40)
    .structure('L', 'loop.for', 360, 24, 400, 260, { tunnels: [{ id: 's', dir: 'in', mode: 'value' }, { id: 's2', dir: 'out', mode: 'last' }, { id: 'v', dir: 'out', mode: 'index' }] }, [frame('f0', body)])
    .node('close', 'instr.close', 820, 40).const('cnt', I, 20, 360, 340)
    .indicator('trace', 'Voltage', arr(F), 820, 140, { kind: 'graph', size: { w: 360, h: 200 } })
    .wire('res.value', 'open.resource').wire('open.session', 'L.tun:s').wire('cnt.value', 'L.count').wire('L.tun:s2', 'close.session').wire('L.tun:v', 'trace.value');
  add('dmm-chart.lfp', 'Read a multimeter into a graph', ['instruments', 'simulated'], 'Opens the simulated multimeter, takes 20 readings in a For Loop and plots them. Swap the resource text for a real address to use a real instrument.', p);
}

// 11. PSU ramp to CSV
{
  const body = new Diagram().node('mul', 'num.mul', 60, 40).const('step', F, 0.5, 20, 140).node('fmt', 'str.format', 200, 40, { pattern: 'VOLT %.2f' })
    .node('wr', 'instr.write', 340, 40).node('rq', 'instr.queryNumber', 500, 40).const('m', S, 'MEAS:VOLT?', 340, 160)
    .node('row', 'arr.build', 660, 120, { count: 2 }).node('s1', 'str.fromNumber', 660, 220, { format: '%.2f' }).node('s2', 'str.fromNumber', 660, 280, { format: '%.3f' })
    .node('csv', 'file.appendCsvRow', 820, 40)
    .wire('@in.i', 'mul.a').wire('step.value', 'mul.b').wire('mul.value', 'fmt.in0').wire('@in.tun:s', 'wr.session').wire('fmt.value', 'wr.command')
    .wire('wr.session', 'rq.session').wire('m.value', 'rq.command').wire('rq.session', '@out.tun:s2')
    .wire('mul.value', 's1.x').wire('rq.value', 's2.x').wire('s1.value', 'row.in0').wire('s2.value', 'row.in1')
    .wire('@in.tun:p', 'csv.path').wire('row.arr', 'csv.values');
  const p = new Program('PSU Ramp', 'Steps a simulated supply and logs the readback.', 'meter')
    .control('path', 'Log file', P, '/tmp/psu-ramp.csv', 40, 200, { kind: 'path', props: { mode: 'save' }, size: { w: 240, h: 28 } })
    .const('res', S, 'SIM::PSU', 40, 40).node('open', 'instr.open', 200, 40).const('cnt', I, 8, 360, 340)
    .structure('L', 'loop.for', 360, 24, 1000, 320, { tunnels: [{ id: 's', dir: 'in', mode: 'value' }, { id: 's2', dir: 'out', mode: 'last' }, { id: 'p', dir: 'in', mode: 'value' }] }, [frame('f0', body)])
    .node('close', 'instr.close', 1420, 40)
    .wire('res.value', 'open.resource').wire('open.session', 'L.tun:s').wire('cnt.value', 'L.count').wire('path.value', 'L.tun:p').wire('L.tun:s2', 'close.session');
  add('psu-ramp-csv.lfp', 'Ramp a power supply and log to CSV', ['instruments', 'simulated', 'files'], 'Steps the simulated supply from 0 to 3.5 V, reads the voltage back at each step and appends each pair to a CSV file.', p);
}

// 12. Limit report
add('limit-report.lfp', 'Limit check report', ['reports', 'instruments'], 'Checks one measurement against its limits, adds it to a report with a verdict, and saves the report as HTML.',
  new Program('Limit Report', 'Writes a pass or fail report.', 'check')
    .control('v', 'Measured volts', F, 3.31, 40, 40).control('out', 'Report file', P, '/tmp/limit-report.html', 40, 240, { kind: 'path', props: { mode: 'save' }, size: { w: 240, h: 28 } })
    .indicator('ok', 'Overall pass', B, 900, 80)
    .const('t', S, 'Output voltage check', 40, 140).node('new', 'rpt.new', 200, 140)
    .const('nm', S, 'Vout', 200, 40).const('un', S, 'V', 200, 20).const('lo', F, 3.2, 360, 20).const('hi', F, 3.4, 360, 20)
    .node('m', 'rpt.measurement', 520, 80).const('fmt', S, 'html', 520, 260).node('save', 'rpt.save', 700, 120)
    .wire('t.value', 'new.title').wire('new.report', 'm.report').wire('nm.value', 'm.name').wire('v.value', 'm.value').wire('un.value', 'm.unit')
    .wire('lo.value', 'm.low').wire('hi.value', 'm.high').wire('m.report', 'save.report').wire('out.value', 'save.path').wire('fmt.value', 'save.format')
    .wire('save.pass', 'ok.value'));

// 13. Sine and statistics
add('sine-statistics.lfp', 'Sine wave and statistics', ['signals', 'graphs'], 'Generates a 50 Hz sine wave, shows it on a graph and reports its mean, RMS and peak to peak.',
  new Program('Sine Statistics', 'Generates and measures a sine wave.', 'wave')
    .control('freq', 'Frequency (Hz)', F, 50, 40, 40).const('amp', F, 1.5, 40, 120).const('n', I, 1000, 40, 180).const('fs', F, 10000, 40, 240)
    .node('sin', 'sig.sine', 220, 120).node('st', 'sig.stats', 400, 40)
    .indicator('wave', 'Wave', WF, 560, 200, { kind: 'graph', size: { w: 360, h: 200 } })
    .indicator('mean', 'Mean', F, 560, 20).indicator('rms', 'RMS', F, 560, 60).indicator('pp', 'Peak to peak', F, 560, 100)
    .wire('freq.value', 'sin.freq').wire('amp.value', 'sin.amp').wire('n.value', 'sin.n').wire('fs.value', 'sin.fs')
    .wire('sin.wave', 'wave.value').wire('sin.wave', 'st.signal').wire('st.mean', 'mean.value').wire('st.rms', 'rms.value').wire('st.pp', 'pp.value'));

// 14. FFT spectrum
add('fft-spectrum.lfp', 'Spectrum of a tone', ['signals', 'graphs'], 'Generates a 1 kHz tone and shows its FFT spectrum with a Hann window, next to the time trace.',
  new Program('FFT Spectrum', 'Spectrum of a tone.', 'wave')
    .const('f', F, 1000, 40, 40).const('n', I, 2048, 40, 120).const('fs', F, 16384, 40, 180)
    .node('tone', 'sig.sine', 220, 40).node('fft', 'sig.fft', 400, 120, { window: 'hann' })
    .indicator('trace', 'Time trace', WF, 560, 20, { kind: 'graph', size: { w: 320, h: 160 } })
    .indicator('spec', 'Spectrum', WF, 560, 200, { kind: 'graph', size: { w: 320, h: 160 } })
    .wire('f.value', 'tone.freq').wire('n.value', 'tone.n').wire('fs.value', 'tone.fs')
    .wire('tone.wave', 'trace.value').wire('tone.wave', 'fft.signal').wire('fs.value', 'fft.fs').wire('fft.spectrum', 'spec.value'));

// 15. THD
add('thd-measurement.lfp', 'Harmonic distortion of a tone', ['signals', 'analysis'], 'Measures total harmonic distortion and the fundamental of a generated tone with the Harmonic Distortion node.',
  new Program('THD Measurement', 'Measures harmonic distortion.', 'wave')
    .const('f', F, 1000, 40, 40).const('amp', F, 1, 40, 100).const('n', I, 4096, 40, 160).const('fs', F, 65536, 40, 220).const('dt', F, 1 / 65536, 220, 300)
    .node('sin', 'sig.sine', 220, 80).node('thd', 'dsp.thd', 400, 80)
    .indicator('thdv', 'THD (%)', F, 600, 40).indicator('fund', 'Fundamental (Hz)', F, 600, 100).indicator('amp2', 'Amplitude', F, 600, 160)
    .wire('f.value', 'sin.freq').wire('amp.value', 'sin.amp').wire('n.value', 'sin.n').wire('fs.value', 'sin.fs')
    .wire('sin.wave', 'thd.x').wire('thd.thd', 'thdv.value').wire('thd.fundamental', 'fund.value').wire('thd.amplitude', 'amp2.value'));

// 16. Moving average
add('moving-average.lfp', 'Smooth a noisy signal', ['signals', 'filters', 'graphs'], 'A Moving Average smooths generated noise. Compare the raw and smoothed graphs, and change the window width in the node settings.',
  new Program('Moving Average', 'Smooths noise.', 'wave')
    .const('amp', F, 0.5, 40, 40).const('n', I, 500, 40, 100).const('fs', F, 5000, 40, 160)
    .node('noise', 'sig.noise', 200, 80).node('ma', 'dsp.movingAverage', 380, 80, { width: 15 })
    .indicator('raw', 'Raw', WF, 540, 20, { kind: 'graph', size: { w: 320, h: 160 } }).indicator('smooth', 'Smoothed', WF, 540, 200, { kind: 'graph', size: { w: 320, h: 160 } })
    .wire('amp.value', 'noise.amp').wire('n.value', 'noise.n').wire('fs.value', 'noise.fs')
    .wire('noise.wave', 'ma.x').wire('noise.wave', 'raw.value').wire('ma.y', 'smooth.value'));

// 17. Peak finder
add('peak-finder.lfp', 'Find peaks in a signal', ['signals', 'analysis'], 'Finds the peaks of a sine wave above a threshold and reports how many there are and where.',
  new Program('Peak Finder', 'Locates peaks.', 'wave')
    .const('f', F, 25, 40, 40).const('n', I, 400, 40, 100).const('fs', F, 2000, 40, 160)
    .node('sin', 'sig.sine', 200, 60).node('pk', 'dsp.peaks', 380, 60, { threshold: 0.5, width: 3 }).node('len', 'arr.length', 560, 40)
    .indicator('count', 'Peak count', I, 720, 40).indicator('at', 'Peak positions', arr(F), 720, 100, { kind: 'array', size: { w: 200, h: 80 } })
    .wire('f.value', 'sin.freq').wire('n.value', 'sin.n').wire('fs.value', 'sin.fs').wire('sin.wave', 'pk.x')
    .wire('pk.locations', 'len.arr').wire('len.value', 'count.value').wire('pk.locations', 'at.value'));

// 18. PID simulation
{
  const body = new Diagram().node('pid', 'ctl.pid', 80, 40, { outMin: 0, outMax: 100 }).node('plant', 'ctl.plant1', 280, 40)
    .const('kp', F, 2, 20, 180).const('ki', F, 1, 20, 240).const('dt', F, 0.1, 20, 300).const('K', F, 1, 220, 180).const('tau', F, 2, 220, 240)
    .wire('@in.tun:sp', 'pid.setpoint').wire('@in.sr:y', 'pid.measured').wire('kp.value', 'pid.kp').wire('ki.value', 'pid.ki').wire('dt.value', 'pid.dt')
    .wire('pid.output', 'plant.u').wire('K.value', 'plant.K').wire('tau.value', 'plant.tau').wire('dt.value', 'plant.dt')
    .wire('plant.y', '@out.sr:y').wire('plant.y', '@out.tun:trace');
  const p = new Program('PID Simulation', 'Closed loop PID on a first order plant.', 'loop')
    .control('sp', 'Setpoint', F, 50, 40, 40).const('y0', F, 0, 40, 160).const('steps', I, 100, 160, 360)
    .structure('L', 'loop.for', 160, 24, 520, 330, { shifts: [{ id: 'y', type: F }], tunnels: [{ id: 'sp', dir: 'in', mode: 'value' }, { id: 'trace', dir: 'out', mode: 'index' }] }, [frame('f0', body)])
    .indicator('resp', 'Response', arr(F), 740, 100, { kind: 'graph', size: { w: 360, h: 200 } })
    .wire('sp.value', 'L.tun:sp').wire('y0.value', 'L.sr:y').wire('steps.value', 'L.count').wire('L.tun:trace', 'resp.value');
  add('pid-simulation.lfp', 'PID control of a simulated plant', ['control', 'simulation', 'loops'], 'A PID node drives a first order plant for 100 steps. The graph shows the response settling on the setpoint, with no hardware.', p);
}

// 19. Ramp and rate limit
add('setpoint-ramp.lfp', 'Setpoint ramp and rate limit', ['control', 'math'], 'Ramps a setpoint toward a target at a fixed rate and limits how quickly a value may change.',
  new Program('Setpoint Ramp', 'Ramp and rate limit.', 'loop')
    .control('target', 'Target', F, 10, 40, 40).const('rate', F, 2, 40, 100).const('dt', F, 0.5, 40, 160).const('init', F, 0, 40, 220)
    .node('ramp', 'ctl.ramp', 220, 80).node('lim', 'ctl.limit', 400, 80).const('rise', F, 1, 400, 200).const('fall', F, 1, 400, 260)
    .indicator('v', 'Ramp value', F, 580, 40).indicator('done', 'Done', B, 580, 100).indicator('lv', 'Limited', F, 580, 160)
    .wire('target.value', 'ramp.target').wire('rate.value', 'ramp.rate').wire('dt.value', 'ramp.dt').wire('init.value', 'ramp.initial')
    .wire('ramp.value', 'lim.x').wire('rise.value', 'lim.rise').wire('fall.value', 'lim.fall').wire('dt.value', 'lim.dt')
    .wire('ramp.value', 'v.value').wire('ramp.done', 'done.value').wire('lim.y', 'lv.value'));

// 20. Data log
{
  // A Sequence makes the read wait for the close: Close Data Log has no outputs to wire the order through.
  const write = new Diagram().const('vals', arr(F), [3.3, 3.31, 3.29, 3.32], 20, 120)
    .node('open', 'log.open', 60, 40).node('wr', 'log.write', 220, 40).node('close', 'log.close', 380, 40)
    .wire('@in.tun:p', 'open.path').wire('open.ref', 'wr.ref').wire('vals.value', 'wr.values').wire('wr.ref', 'close.ref');
  const readBack = new Diagram().const('grp', S, 'data', 20, 120).const('chn', S, 'value', 20, 180).node('rd', 'log.read', 160, 40)
    .wire('@in.tun:p', 'rd.path').wire('grp.value', 'rd.group').wire('chn.value', 'rd.channel').wire('rd.values', '@out.tun:back');
  add('data-log.lfp', 'Write and read a data log', ['files', 'data'], 'Writes a list of readings to a data log file, closes it, then reads the same channel back.',
    new Program('Data Log', 'Logs and reads back readings.', 'file')
      .control('path', 'Log file', P, '/tmp/example.lflog', 40, 40, { kind: 'path', props: { mode: 'save' }, size: { w: 240, h: 28 } })
      .structure('S', 'sequence', 240, 24, 560, 260, { tunnels: [{ id: 'p', dir: 'in', mode: 'value' }, { id: 'back', dir: 'out', mode: 'value' }] },
        [frame('f0', write), frame('f1', readBack)])
      .indicator('back', 'Values read back', arr(F), 900, 200, { kind: 'array', size: { w: 200, h: 80 } })
      .wire('path.value', 'S.tun:p').wire('S.tun:back', 'back.value'));
}

// 21. SQLite database
add('sqlite-database.lfp', 'SQLite database', ['database', 'data'], 'Creates a table in a SQLite file, inserts a row with bound parameters and reads the rows back.',
  new Program('SQLite Database', 'Stores and reads results in SQLite.', 'file')
    .const('conn', S, 'sqlite:///tmp/labflow-example.db', 40, 40).node('open', 'db.open', 240, 40)
    .const('create', S, 'CREATE TABLE IF NOT EXISTS results (name TEXT, volts REAL)', 240, 160)
    .node('mk', 'db.exec', 400, 40).const('ins', S, 'INSERT INTO results (name, volts) VALUES (?, ?)', 400, 160)
    .const('prm', arr(S), ['Vout', '3.31'], 400, 220).node('in', 'db.exec', 600, 40).const('sel', S, 'SELECT name, volts FROM results', 600, 160)
    .node('q', 'db.query', 800, 40).node('close', 'db.close', 1000, 40)
    .indicator('rows', 'Rows', arr(arr(S)), 1000, 140, { kind: 'table', size: { w: 280, h: 140 } })
    .wire('conn.value', 'open.connection').wire('open.ref', 'mk.ref').wire('create.value', 'mk.sql').wire('mk.ref', 'in.ref').wire('ins.value', 'in.sql').wire('prm.value', 'in.params')
    .wire('in.ref', 'q.ref').wire('sel.value', 'q.sql').wire('q.ref', 'close.ref').wire('q.rows', 'rows.value'));

// 22. Excel report
add('excel-report.lfp', 'Excel workbook report', ['reports', 'files'], 'Opens a workbook, writes a header cell and a table of results, and saves it.',
  new Program('Excel Report', 'Writes results to a workbook.', 'file')
    .control('path', 'Workbook', P, '/tmp/labflow-results.xlsx', 40, 40, { kind: 'path', props: { mode: 'save' }, size: { w: 240, h: 28 } })
    .const('sheet', S, 'Results', 240, 160).const('c1', S, 'A1', 240, 220).const('title', S, 'Bench results', 240, 280).const('c2', S, 'A3', 440, 220)
    .const('data', arr(arr(F)), [[1, 3.3], [2, 3.31], [3, 3.29]], 440, 280).const('hdr', arr(S), ['Run', 'Volts'], 440, 340)
    .node('open', 'xl.open', 240, 40).node('cell', 'xl.writeCell', 440, 40).node('tbl', 'xl.writeTable', 640, 40).node('save', 'xl.save', 840, 40)
    .indicator('saved', 'Saved to', P, 1000, 40, { kind: 'path', size: { w: 240, h: 28 } })
    .wire('path.value', 'open.path').wire('open.wb', 'cell.wb').wire('sheet.value', 'cell.sheet').wire('c1.value', 'cell.cell').wire('title.value', 'cell.value')
    .wire('cell.wb', 'tbl.wb').wire('sheet.value', 'tbl.sheet').wire('c2.value', 'tbl.cell').wire('data.value', 'tbl.data').wire('hdr.value', 'tbl.header')
    .wire('tbl.wb', 'save.wb').wire('save.path', 'saved.value'));

// 23. Image blobs
add('image-blobs.lfp', 'Find blobs in an image', ['images', 'vision'], 'Grabs a frame from the simulated camera, thresholds it and counts the bright blobs.',
  new Program('Image Blobs', 'Counts blobs in a simulated frame.', 'check')
    .const('cam', S, 'SIM::camera', 40, 40).node('grab', 'img.grab', 200, 40).node('gray', 'img.grayscale', 360, 40).node('thr', 'img.threshold', 520, 40, { mode: 'otsu' })
    .const('lvl', F, 128, 360, 160).node('blobs', 'img.blobs', 700, 40, { level: 127, minArea: 4 })
    .indicator('img', 'Frame', IMG, 700, 200, { kind: 'image', size: { w: 240, h: 180 } }).indicator('count', 'Blob count', I, 900, 40)
    .indicator('areas', 'Areas', arr(F), 900, 100, { kind: 'array', size: { w: 200, h: 80 } })
    .wire('cam.value', 'grab.device').wire('grab.image', 'gray.image').wire('gray.image', 'thr.image').wire('lvl.value', 'thr.level')
    .wire('thr.image', 'blobs.image').wire('grab.image', 'img.value').wire('blobs.count', 'count.value').wire('blobs.areas', 'areas.value'));

// 24. Config file
add('config-file.lfp', 'Write a setting to a config file', ['files', 'data'], 'Opens a config file, sets one value in a section, saves it and closes it. The session wire carries the order.',
  new Program('Config File', 'Stores a setting.', 'file')
    .control('path', 'Config file', P, '/tmp/labflow-example.ini', 40, 40, { kind: 'path', props: { mode: 'save' }, size: { w: 240, h: 28 } })
    .const('sec', S, 'bench', 240, 160).const('key', S, 'limit', 240, 220).const('val', S, '3.4', 240, 280)
    .node('open', 'ini.open', 240, 40).node('set', 'ini.set', 420, 40).node('save', 'ini.save', 600, 40).node('close', 'ini.close', 760, 40)
    .wire('path.value', 'open.path').wire('open.ref', 'set.ref').wire('sec.value', 'set.section').wire('key.value', 'set.key').wire('val.value', 'set.value')
    .wire('set.ref', 'save.ref').wire('save.ref', 'close.ref'));

// 25. Produce then consume
{
  const producer = new Diagram().node('mul', 'num.mul', 80, 40).const('k', F, 0.5, 20, 140).wire('@in.i', 'mul.a').wire('k.value', 'mul.b').wire('mul.value', '@out.tun:items');
  const consumer = new Diagram().node('sq', 'num.mul', 80, 40).wire('@in.tun:items', 'sq.a').wire('@in.tun:items', 'sq.b').wire('sq.value', '@out.tun:sq');
  const p = new Program('Produce Then Consume', 'One loop produces a list and a second loop consumes it.', 'loop')
    .const('n', I, 8, 40, 40)
    .structure('P', 'loop.for', 160, 24, 300, 160, { tunnels: [{ id: 'items', dir: 'out', mode: 'index' }] }, [frame('f0', producer)])
    .structure('C', 'loop.for', 520, 24, 300, 160, { tunnels: [{ id: 'items', dir: 'in', mode: 'index' }, { id: 'sq', dir: 'out', mode: 'index' }] }, [frame('f0', consumer)])
    .node('sum', 'arr.sum', 880, 40)
    .indicator('made', 'Produced', arr(F), 160, 240, { kind: 'array', size: { w: 200, h: 80 } }).indicator('squares', 'Squares', arr(F), 520, 240, { kind: 'array', size: { w: 200, h: 80 } })
    .indicator('total', 'Total', F, 1020, 40)
    .wire('n.value', 'P.count').wire('P.tun:items', 'C.tun:items').wire('P.tun:items', 'made.value').wire('C.tun:sq', 'squares.value')
    .wire('C.tun:sq', 'sum.arr').wire('sum.value', 'total.value');
  add('produce-then-consume.lfp', 'Produce, then consume', ['structures', 'patterns', 'loops'], 'One loop produces a list of values, and a second loop steps through that list. Two stages of a pipeline with no queue needed.', p);
}

// 26-28. LDO Vout sweep: two subprograms and the sweep that calls them.
{
  const XY = { k: 'record', fields: [{ name: 'x', type: arr(F) }, { name: 'y', type: arr(F) }] };
  add('set-psu-voltage.lfp', 'Set PSU Voltage', ['instruments', 'subprograms'], 'A subprogram the LDO Vout sweep calls: sets the supply voltage and current limit and turns the output on (VOLT, CURR, OUTP ON).',
    new Program('Set PSU Voltage', 'Sets the supply voltage and current limit, output on.', 'meter')
      .control('session', 'session', SESSION, '', 40, 40, { kind: 'text' }).control('vin', 'Vin (V)', F, 3.6, 40, 120).control('ilim', 'Current limit (A)', F, 0.5, 40, 200)
      .control('errin', 'error in', ERR, { status: false, code: 0, source: '' }, 40, 280, { kind: 'errorBox', size: { w: 240, h: 56 } })
      .node('fmt', 'str.format', 220, 120, { pattern: 'VOLT %.3f;CURR %.3f;OUTP ON' }).node('wr', 'instr.write', 400, 40)
      .indicator('sessout', 'session out', SESSION, 600, 40, { kind: 'text' }).indicator('errout', 'error out', ERR, 600, 120, { kind: 'errorBox', size: { w: 240, h: 56 } })
      .wire('vin.value', 'fmt.in0').wire('ilim.value', 'fmt.in1').wire('session.value', 'wr.session').wire('fmt.value', 'wr.command').wire('errin.value', 'wr.errIn')
      .wire('wr.session', 'sessout.value').wire('wr.errOut', 'errout.value'));

  const settle = new Diagram().node('w', 'time.wait', 60, 40).wire('@in.tun:ms', 'w.ms');
  const read = new Diagram().node('q', 'instr.queryNumber', 80, 40).const('cmd', S, 'MEAS:VOLT:DC?', 20, 140)
    .wire('@in.tun:s', 'q.session').wire('cmd.value', 'q.command').wire('@in.tun:e', 'q.errIn')
    .wire('q.session', '@out.tun:so').wire('q.value', '@out.tun:v').wire('q.errOut', '@out.tun:eo');
  add('read-dmm-vout.lfp', 'Read DMM Vout', ['instruments', 'subprograms'], 'A subprogram the LDO Vout sweep calls: waits the settle time, then reads the DC voltage from the multimeter (MEAS:VOLT:DC?).',
    new Program('Read DMM Vout', 'Waits to settle, then reads Vout.', 'meter')
      .control('session', 'session', SESSION, '', 40, 40, { kind: 'text' }).control('settle', 'Settle (ms)', F, 50, 40, 120)
      .control('errin', 'error in', ERR, { status: false, code: 0, source: '' }, 40, 200, { kind: 'errorBox', size: { w: 240, h: 56 } })
      .structure('S', 'sequence', 220, 24, 400, 220, { tunnels: [{ id: 'ms', dir: 'in', mode: 'value' }, { id: 's', dir: 'in', mode: 'value' }, { id: 'e', dir: 'in', mode: 'value' },
        { id: 'so', dir: 'out', mode: 'value' }, { id: 'v', dir: 'out', mode: 'value' }, { id: 'eo', dir: 'out', mode: 'value' }] }, [frame('f0', settle), frame('f1', read)])
      .indicator('vout', 'Vout (V)', F, 700, 40).indicator('sessout', 'session out', SESSION, 700, 120, { kind: 'text' })
      .indicator('errout', 'error out', ERR, 700, 200, { kind: 'errorBox', size: { w: 240, h: 56 } })
      .wire('settle.value', 'S.tun:ms').wire('session.value', 'S.tun:s').wire('errin.value', 'S.tun:e')
      .wire('S.tun:so', 'sessout.value').wire('S.tun:v', 'vout.value').wire('S.tun:eo', 'errout.value'));

  const body = new Diagram().node('m', 'num.mul', 40, 40).node('v', 'num.add', 160, 40)
    .node('set', 'sub', 280, 40, { path: 'set-psu-voltage.lfp' }).node('rd', 'sub', 460, 40, { path: 'read-dmm-vout.lfp' })
    .wire('@in.i', 'm.a').wire('@in.tun:sp', 'm.b').wire('@in.tun:st', 'v.a').wire('m.value', 'v.b')
    .wire('@in.tun:ps', 'set.in:session').wire('v.value', 'set.in:vin').wire('@in.tun:il', 'set.in:ilim').wire('@in.tun:e', 'set.in:errin')
    .wire('@in.tun:ds', 'rd.in:session').wire('@in.tun:se', 'rd.in:settle').wire('set.out:errout', 'rd.in:errin')
    .wire('set.out:sessout', '@out.tun:ps2').wire('rd.out:sessout', '@out.tun:ds2').wire('rd.out:errout', '@out.tun:e2')
    .wire('v.value', '@out.tun:vin').wire('rd.out:vout', '@out.tun:vout');
  const p = new Program('LDO Vout Sweep', 'Sweeps an LDO input and checks its output stays within 3.3 V +/-2%.', 'meter')
    .control('psu', 'PSU resource', S, 'SIM::PSU', 40, 40, { kind: 'resource', size: { w: 216, h: 28 } }).control('dmm', 'DMM resource', S, 'SIM::DMM', 40, 120, { kind: 'resource', size: { w: 216, h: 28 } })
    .control('start', 'Vin start (V)', F, 3.6, 40, 200).control('stop', 'Vin stop (V)', F, 5.5, 40, 260).control('step', 'Vin step (V)', F, 0.1, 40, 320)
    .control('ilim', 'Current limit (A)', F, 0.5, 40, 380).control('settle', 'Settle (ms)', F, 50, 40, 440)
    .control('lo', 'Vout low (V)', F, 3.234, 40, 500).control('hi', 'Vout high (V)', F, 3.366, 40, 560)
    .node('op', 'instr.open', 240, 40).node('od', 'instr.open', 240, 120)
    .node('span', 'num.sub', 240, 220).node('div', 'num.div', 360, 220).node('rnd', 'num.round', 480, 220).node('n', 'num.inc', 600, 220)
    .structure('L', 'loop.for', 720, 24, 720, 300, { tunnels: [
      { id: 'ps', dir: 'in', mode: 'value' }, { id: 'ds', dir: 'in', mode: 'value' }, { id: 'e', dir: 'in', mode: 'value' }, { id: 'st', dir: 'in', mode: 'value' },
      { id: 'sp', dir: 'in', mode: 'value' }, { id: 'il', dir: 'in', mode: 'value' }, { id: 'se', dir: 'in', mode: 'value' },
      { id: 'ps2', dir: 'out', mode: 'last' }, { id: 'ds2', dir: 'out', mode: 'last' }, { id: 'e2', dir: 'out', mode: 'last' },
      { id: 'vin', dir: 'out', mode: 'index' }, { id: 'vout', dir: 'out', mode: 'index' }] }, [frame('f0', body)])
    .node('cp', 'instr.close', 1500, 40).node('cd', 'instr.close', 1640, 40)
    .node('xy', 'rec.bundle', 1500, 200, { fields: [{ name: 'x', type: arr(F) }, { name: 'y', type: arr(F) }] })
    .node('mm', 'arr.minMax', 1500, 320).node('cnt', 'arr.length', 1500, 440).const('nom', F, 3.3, 1500, 520)
    .node('dlo', 'num.sub', 1660, 320).node('dhi', 'num.sub', 1660, 400).node('alo', 'num.abs', 1780, 320).node('ahi', 'num.abs', 1780, 400)
    .node('far', 'cmp.gt', 1900, 360).node('worst', 'cmp.select', 2020, 360)
    .node('pp', 'num.sub', 1660, 480).const('k', F, 1000, 1660, 560).node('mv', 'num.mul', 1780, 520)
    .node('inlo', 'cmp.inRange', 1660, 640).node('inhi', 'cmp.inRange', 1660, 720).node('ok', 'bool.and', 1780, 680)
    .const('ptxt', S, 'PASS: every point is within limits', 1780, 760).const('ftxt', S, 'FAIL: Vout left the limits', 1780, 820).node('stat', 'cmp.select', 1900, 760)
    .indicator('graph', 'Vout vs Vin', XY, 2160, 40, { kind: 'xyGraph', size: { w: 360, h: 200 }, props: { xLabel: 'Vin (V)', yLabel: 'Vout (V)', lowLimit: 3.234, highLimit: 3.366 } })
    .indicator('pass', 'PASS', B, 2160, 280, { kind: 'led' }).indicator('points', 'Points', I, 2160, 340).indicator('worstv', 'Worst Vout (V)', F, 2160, 400)
    .indicator('reg', 'Line regulation (mV)', F, 2160, 460).indicator('status', 'Status', S, 2160, 520, { size: { w: 280, h: 28 } })
    .indicator('err', 'Error', ERR, 2160, 580, { kind: 'errorBox', size: { w: 240, h: 56 } })
    .wire('psu.value', 'op.resource').wire('dmm.value', 'od.resource').wire('op.errOut', 'od.errIn')
    .wire('stop.value', 'span.a').wire('start.value', 'span.b').wire('span.value', 'div.a').wire('step.value', 'div.b').wire('div.value', 'rnd.x').wire('rnd.value', 'n.x').wire('n.value', 'L.count')
    .wire('op.session', 'L.tun:ps').wire('od.session', 'L.tun:ds').wire('od.errOut', 'L.tun:e').wire('start.value', 'L.tun:st').wire('step.value', 'L.tun:sp')
    .wire('ilim.value', 'L.tun:il').wire('settle.value', 'L.tun:se')
    .wire('L.tun:ps2', 'cp.session').wire('L.tun:e2', 'cp.errorIn').wire('L.tun:ds2', 'cd.session').wire('cp.errOut', 'cd.errorIn').wire('cd.errOut', 'err.value')
    .wire('L.tun:vin', 'xy.x').wire('L.tun:vout', 'xy.y').wire('xy.rec', 'graph.value')
    .wire('L.tun:vout', 'mm.arr').wire('L.tun:vout', 'cnt.arr').wire('cnt.value', 'points.value')
    .wire('mm.min', 'dlo.a').wire('nom.value', 'dlo.b').wire('mm.max', 'dhi.a').wire('nom.value', 'dhi.b').wire('dlo.value', 'alo.x').wire('dhi.value', 'ahi.x')
    .wire('ahi.value', 'far.a').wire('alo.value', 'far.b').wire('far.value', 'worst.s').wire('mm.max', 'worst.t').wire('mm.min', 'worst.f').wire('worst.value', 'worstv.value')
    .wire('mm.max', 'pp.a').wire('mm.min', 'pp.b').wire('pp.value', 'mv.a').wire('k.value', 'mv.b').wire('mv.value', 'reg.value')
    .wire('lo.value', 'inlo.lo').wire('mm.min', 'inlo.x').wire('hi.value', 'inlo.hi').wire('lo.value', 'inhi.lo').wire('mm.max', 'inhi.x').wire('hi.value', 'inhi.hi')
    .wire('inlo.inRange', 'ok.a').wire('inhi.inRange', 'ok.b').wire('ok.value', 'pass.value')
    .wire('ok.value', 'stat.s').wire('ptxt.value', 'stat.t').wire('ftxt.value', 'stat.f').wire('stat.value', 'status.value');
  add('ldo-vout-sweep.lfp', 'LDO Vout sweep', ['instruments', 'simulated', 'subprograms', 'graphs'], 'Steps a simulated supply from 3.6 V to 5.5 V in 0.1 V steps (0.5 A limit, 50 ms settle), reads Vout at each step and checks it stays within 3.234 V to 3.366 V. Shows Vout against Vin, the worst Vout, line regulation in mV and a PASS light. Calls Set PSU Voltage and Read DMM Vout.', p);
}

// 29. Event structure: a Stop button and a timeout
{
  // Every 100 ms with no event the timeout frame adds 1 to the count. Stop (a latch button) ends the loop, and so
  // does reaching the limit. The Stop terminal sits inside its frame, so the latch is read when it is pressed.
  const onStop = new Diagram().node('stop', 'terminal', 60, 40, { item: 'stop' }).const('yes', B, true, 60, 110)
    .wire('@in.tun:n', '@out.tun:n2').wire('yes.value', '@out.tun:stop');
  const onTimeout = new Diagram().node('inc', 'num.inc', 60, 40).const('no', B, false, 60, 110)
    .wire('@in.tun:n', 'inc.x').wire('inc.value', '@out.tun:n2').wire('no.value', '@out.tun:stop');
  const body = new Diagram().const('ms', I, 100, 20, 20)
    .structure('E', 'event', 80, 40, 320, 200, { tunnels: [{ id: 'stop', dir: 'out', mode: 'value' }, { id: 'n', dir: 'in', mode: 'value' }, { id: 'n2', dir: 'out', mode: 'value' }] },
      [frame('f0', onStop, { events: [{ source: 'stop', type: 'valueChange' }] }), frame('f1', onTimeout, { events: [], isTimeout: true })])
    .node('ge', 'cmp.ge', 440, 160).node('or', 'bool.or', 520, 100)
    .wire('ms.value', 'E.timeout').wire('@in.sr:n', 'E.tun:n').wire('E.tun:n2', '@out.sr:n')
    .wire('E.tun:n2', 'ge.a').wire('@in.tun:lim', 'ge.b').wire('E.tun:stop', 'or.a').wire('ge.value', 'or.b').wire('or.value', '@out.stop')
    // The Ticks terminal sits in the loop, so the panel shows the count as it goes.
    .node('ticks', 'terminal', 600, 40, { item: 'ticks' }).wire('E.tun:n2', 'ticks.value');
  const p = new Program('Event Loop', 'Handles a Stop button and a timeout in an Event Structure.', 'loop')
    .control('stop', 'Stop', B, false, null, null, { kind: 'button', props: { mechanical: 'latch' } })
    .control('limit', 'Stop after (ticks)', F, 30, 40, 120).const('zero', F, 0, 40, 40)
    .structure('L', 'loop.while', 160, 24, 720, 300, { stopWhen: 'true', shifts: [{ id: 'n', type: F }], tunnels: [{ id: 'lim', dir: 'in', mode: 'value' }] }, [frame('f0', body)])
    .indicator('ticks', 'Ticks', F, null, null)
    .wire('zero.value', 'L.sr:n').wire('limit.value', 'L.tun:lim');
  add('event-structure.lfp', 'Event Structure: a button and a timeout', ['structures', 'events', 'patterns'], 'A While Loop waits in an Event Structure. Every 100 ms with no event the timeout frame counts a tick, and Ticks shows the count live. Press Stop, or reach the limit, and the loop ends.', p);
}

// 30. Producer and consumer with a queue
{
  // Two loops run at the same time. The producer adds ten values to a queue; the consumer takes them in order
  // (it waits while the queue is empty), keeps a running sum, and the queue is closed when the consumer is done.
  const producer = new Diagram().node('mul', 'num.mul', 60, 40).const('k', F, 0.5, 20, 140).node('enq', 'q.enqueue', 220, 60)
    .wire('@in.i', 'mul.a').wire('k.value', 'mul.b').wire('@in.tun:q', 'enq.queue').wire('mul.value', 'enq.element');
  const consumer = new Diagram().node('deq', 'q.dequeue', 60, 40).node('add', 'num.add', 240, 120)
    .wire('@in.tun:q', 'deq.queue').wire('deq.queueOut', '@out.tun:q2').wire('deq.element', '@out.tun:items')
    .wire('deq.element', 'add.a').wire('@in.sr:sum', 'add.b').wire('add.value', '@out.sr:sum');
  const p = new Program('Queue Producer Consumer', 'A producer loop and a consumer loop share a queue.', 'loop')
    .const('n', I, 10, 40, 200).node('mk', 'q.create', 40, 40, { type: F }).const('zero', F, 0, 520, 260)
    .structure('P', 'loop.for', 200, 24, 300, 180, { tunnels: [{ id: 'q', dir: 'in', mode: 'value' }] }, [frame('f0', producer)])
    .structure('C', 'loop.for', 200, 240, 360, 200, { shifts: [{ id: 'sum', type: F }],
      tunnels: [{ id: 'q', dir: 'in', mode: 'value' }, { id: 'q2', dir: 'out', mode: 'last' }, { id: 'items', dir: 'out', mode: 'index' }] }, [frame('f0', consumer)])
    .node('rel', 'q.release', 620, 260)
    .indicator('got', 'Consumed', arr(F), 720, 120, { kind: 'array', size: { w: 200, h: 80 } }).indicator('total', 'Sum', F, 720, 260)
    .wire('mk.queue', 'P.tun:q').wire('mk.queue', 'C.tun:q').wire('n.value', 'P.count').wire('n.value', 'C.count').wire('zero.value', 'C.sr:sum')
    .wire('C.tun:q2', 'rel.queue').wire('C.tun:items', 'got.value').wire('C.sr:sum', 'total.value');
  add('queue-producer-consumer.lfp', 'Producer and consumer with a queue', ['structures', 'patterns', 'queues', 'loops'], 'A producer loop adds ten values to a queue while a consumer loop, running at the same time, takes them in order and sums them. The queue is closed at the end.', p);
}

// 31. Classes: inheritance and a cast
{
  // Sensor has an offset and a tag. Thermocouple is a Sensor with a gain. The program makes a Thermocouple, sets
  // inherited and own fields, casts it to Sensor to read the inherited ones, and computes offset + gain * 25.
  // Method programs are left out on purpose: they store their class's absolute path, so they would break when the
  // examples are copied to ~/Documents.
  const dir = join(out, 'sensor-classes');
  mkdirSync(dir, { recursive: true });
  const cls = (name, parent, fields) => ({ format: 'labflow.class', version: 1, name, parent, fields, methods: [] });
  writeFileSync(join(dir, 'Sensor.lfclass'), JSON.stringify(cls('Sensor', null, [{ name: 'offset', type: F, private: false }, { name: 'tag', type: S, private: false }]), null, 2) + '\n');
  writeFileSync(join(dir, 'Thermocouple.lfclass'), JSON.stringify(cls('Thermocouple', 'Sensor.lfclass', [{ name: 'gain', type: F, private: false }]), null, 2) + '\n');
  const TC = 'sensor-classes/Thermocouple.lfclass', SENSOR = 'sensor-classes/Sensor.lfclass';
  const p = new Program('Sensor Classes', 'A child class, its inherited fields and a cast to the parent.', 'check')
    .control('tag', 'Tag', S, 'TC1', 40, 300).const('off', F, 1, 200, 160).const('g', F, 0.04, 360, 160).const('t', F, 25, 760, 260)
    .node('new', 'obj.new', 40, 40, { class: TC })
    .node('setOff', 'obj.set', 200, 40, { field: 'offset' }).node('setGain', 'obj.set', 360, 40, { field: 'gain' }).node('setTag', 'obj.set', 520, 40, { field: 'tag' })
    .node('cast', 'obj.cast', 680, 40, { class: SENSOR }).node('getOff', 'obj.get', 840, 20, { field: 'offset' }).node('getTag', 'obj.get', 840, 100, { field: 'tag' })
    .node('getGain', 'obj.get', 680, 200, { field: 'gain' }).node('mul', 'num.mul', 840, 220).node('add', 'num.add', 1000, 120)
    .indicator('otag', 'Sensor tag', S, 1160, 40).indicator('ooff', 'Offset', F, 1160, 100).indicator('reading', 'Reading', F, 1160, 160)
    .wire('new.object', 'setOff.object').wire('off.value', 'setOff.value').wire('setOff.object', 'setGain.object').wire('g.value', 'setGain.value')
    .wire('setGain.object', 'setTag.object').wire('tag.value', 'setTag.value').wire('setTag.object', 'cast.object')
    .wire('cast.object', 'getOff.object').wire('cast.object', 'getTag.object').wire('setTag.object', 'getGain.object')
    .wire('getGain.value', 'mul.a').wire('t.value', 'mul.b').wire('getOff.value', 'add.a').wire('mul.value', 'add.b')
    .wire('getTag.value', 'otag.value').wire('getOff.value', 'ooff.value').wire('add.value', 'reading.value');
  add('sensor-classes.lfp', 'Classes: inheritance and a cast', ['classes', 'records'], 'Makes a Thermocouple, a child of the Sensor class, sets its own and inherited fields, casts it to Sensor and computes offset + gain * 25.', p);
}

// Functional global (an action engine): a non-reentrant subprogram whose While loop runs once and keeps its value in an
// uninitialized shift register, so every call site in the run reads and writes the same stored value.
{
  const ACTION = { k: 'enum', items: ['Get', 'Set', 'Add'] };
  const get = new Diagram().wire('@in.tun:old', '@out.tun:o');
  const set = new Diagram().wire('@in.tun:v', '@out.tun:o');
  const addF = new Diagram().node('add', 'num.add', 60, 40).wire('@in.tun:old', 'add.a').wire('@in.tun:v', 'add.b').wire('add.value', '@out.tun:o');
  const body = new Diagram().const('stop', B, true, 300, 170)
    .structure('c', 'case', 40, 30, 220, 140, { tunnels: [{ id: 'v', dir: 'in', mode: 'value' },
      { id: 'old', dir: 'in', mode: 'value' }, { id: 'o', dir: 'out', mode: 'value' }] },
    [frame('f0', get, { match: ['Get'] }), frame('f1', set, { match: ['Set'] }), frame('f2', addF, { match: ['Add'] })])
    .wire('@in.tun:a', 'c.select').wire('@in.tun:v', 'c.tun:v').wire('@in.sr:s', 'c.tun:old').wire('c.tun:o', '@out.sr:s').wire('stop.value', '@out.stop');
  const store = new Program('Stored Value', 'A functional global: Set stores the value, Add adds to it, Get gives it back. Non-reentrant, so every call shares one stored value.', 'gear')
    .control('action', 'Action', ACTION, 0, 40, 40, { kind: 'enum' }).control('value', 'Value', F, 0, 40, 140)
    .structure('L', 'loop.while', 180, 20, 400, 240, { stopWhen: 'true', shifts: [{ id: 's', type: F }],
      tunnels: [{ id: 'a', dir: 'in', mode: 'value' }, { id: 'v', dir: 'in', mode: 'value' }] }, [frame('f0', body)])
    .indicator('stored', 'Stored', F, 660, 120)
    .wire('action.value', 'L.tun:a').wire('value.value', 'L.tun:v').wire('L.sr:s', 'stored.value');
  store.reentrancy = 'nonReentrant';
  add('fgv-stored-value.lfp', 'Stored Value (functional global)', ['structures', 'subprograms', 'loops'], 'The functional global that Functional global calls. Its shift register has nothing wired outside, so it keeps the value between calls. Set the program to Non-reentrant so all callers share it.', store);

  const callIn = (d, id, action, x, y) => d.const(`${id}a`, ACTION, action, x, y + 60).node(id, 'sub', x + 120, y, { path: 'fgv-stored-value.lfp' })
    .wire(`${id}a.value`, `${id}.in:action`);
  const f0 = callIn(new Diagram(), 'set', 1, 20, 40).const('five', F, 5, 20, 160).wire('five.value', 'set.in:value');
  const loopBody = callIn(new Diagram(), 'add', 2, 20, 30).const('two', F, 2, 20, 140).wire('two.value', 'add.in:value').wire('add.out:stored', '@out.tun:r');
  const f1 = new Diagram().const('n', I, 3, 20, 20)
    .structure('L', 'loop.for', 60, 40, 300, 200, { tunnels: [{ id: 'r', dir: 'out', mode: 'index' }] }, [frame('f0', loopBody)])
    .wire('n.value', 'L.count').wire('L.tun:r', '@out.tun:adds');
  const f2 = callIn(new Diagram(), 'get', 0, 20, 40).wire('get.out:stored', '@out.tun:final');
  const p = new Program('Functional Global', 'Stores 5, adds 2 three times and reads the result, through three different call sites of one functional global.', 'gear')
    .structure('seq', 'sequence', 40, 30, 760, 300, { tunnels: [{ id: 'adds', dir: 'out', mode: 'value' }, { id: 'final', dir: 'out', mode: 'value' }] },
      [frame('f0', f0), frame('f1', f1), frame('f2', f2)])
    .indicator('adds', 'After each Add', arr(F), 860, 80, { kind: 'array' }).indicator('final', 'Final value', F, 860, 200)
    .wire('seq.tun:adds', 'adds.value').wire('seq.tun:final', 'final.value');
  add('functional-global.lfp', 'Functional global (action engine)', ['structures', 'subprograms', 'loops'], 'Shares one value between call sites with a non-reentrant subprogram that keeps it in an uninitialized shift register. Stores 5, adds 2 three times (7, 9, 11) and reads 11 back.', p);
}

writeFileSync(join(out, 'index.json'), JSON.stringify(examples, null, 2) + '\n');
console.log(`Wrote ${examples.length} examples to ${out}`);

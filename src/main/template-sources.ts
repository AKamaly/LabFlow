// The source of the three program templates under templates/*.lftpl/. `node scripts/make-templates.mjs` writes
// them to disk; templates.test.ts checks the files on disk still match. `{{name}}` is replaced when a template
// is instantiated (src/main/templates.ts).
import { serializeProgram, serializeProject } from '../shared/model/schema';
import type { Diagram, DiagramNode, Frame, PanelItem, ProgramDoc, ProjectDoc, Wire } from '../shared/model/types';
import type { DataType } from '../shared/types/datatype';

export interface TemplateMeta { name: string; description: string; params: { key: string; label: string; default: string }[] }

const F64: DataType = { k: 'f64' };
const I32: DataType = { k: 'i32' };
const STR: DataType = { k: 'string' };
const BOOL: DataType = { k: 'bool' };
const MSG: DataType = { k: 'record', fields: [{ name: 'msg', type: STR }, { name: 'data', type: STR }] };
const STATES: DataType = { k: 'enum', items: ['Init', 'Idle', 'Measure', 'Stop'] };

function kindOf(t: DataType, role: 'control' | 'indicator'): PanelItem['kind'] {
  if (t.k === 'bool') return role === 'control' ? 'toggle' : 'led';
  if (t.k === 'string') return 'text';
  if (t.k === 'array') return 'array';
  if (t.k === 'enum') return 'enum';
  return 'numeric';
}
let row = 0;
const item = (id: string, role: 'control' | 'indicator', label: string, type: DataType, value: unknown, props: Record<string, unknown> = {}): PanelItem =>
  ({ id, kind: kindOf(type, role), role, label, showLabel: true, x: role === 'control' ? 32 : 320, y: 48 + 64 * (row++ % 6), w: 160, h: 24,
    type, value, props: type.k === 'enum' ? { items: (type as { items: string[] }).items, ...props } : props });
const node = (id: string, kind: string, x: number, y: number, config: Record<string, unknown> = {}, frames?: Frame[], label?: string): DiagramNode =>
  ({ id, kind, x, y, config, ...(frames ? { frames } : {}), ...(label ? { label } : {}), ...(frames ? { w: 480, h: 260 } : {}) });
const term = (id: string, x: number, y: number): DiagramNode => node(id, 'terminal', x, y, { item: id });
const konst = (id: string, x: number, y: number, type: DataType, value: unknown): DiagramNode => node(id, 'const', x, y, { type, value });
let seq = 0;
const wire = (from: string, to: string): Wire => {
  const split = (s: string) => ({ node: s.slice(0, s.indexOf('.')), port: s.slice(s.indexOf('.') + 1) });
  return { id: `w${++seq}`, from: split(from), to: split(to) };
};
const diagram = (nodes: DiagramNode[], wires: Wire[], notes: Diagram['notes'] = []): Diagram => ({ nodes, wires, notes });
const frame = (id: string, d: Diagram, extra: Partial<Frame> = {}): Frame => ({ id, ...extra, diagram: d });

function program(id: string, name: string, description: string, items: PanelItem[], d: Diagram,
  connector = { inputs: [] as string[], outputs: [] as string[] }): ProgramDoc {
  return { format: 'labflow.program', version: 1, id, name, description, panel: { width: 640, height: 480, items }, diagram: d,
    connector, icon: { text: name.slice(0, 8), glyph: 'loop' } };
}
const project = (programs: string[]): ProjectDoc =>
  ({ format: 'labflow.project', version: 1, name: '{{name}}', programs, instruments: [{ alias: 'DMM', resource: 'SIM::DMM' }] });

const meta = (name: string, description: string, def: string): TemplateMeta =>
  ({ name, description, params: [{ key: 'name', label: 'Project name', default: def }] });

// ---- State machine -------------------------------------------------------------------------

function stateMachine(): Record<string, string> {
  seq = 0;
  row = 0;
  const e = (s: string) => STATES.k === 'enum' ? STATES.items.indexOf(s) : 0;
  const next = (s: string) => konst('next', 20, 20, STATES, e(s));
  const no = konst('no', 20, 60, BOOL, false);
  const caseFrames: Frame[] = [
    frame('init', diagram([next('Measure'), no], [wire('next.value', '@out.tun:next'), wire('no.value', '@out.tun:stop'),
      wire('@in.tun:prev', '@out.tun:reading')]), { match: ['Init'] }),
    frame('idle', diagram([next('Stop'), no, konst('ms', 20, 100, F64, 10), node('wait', 'time.wait', 120, 100)],
      [wire('next.value', '@out.tun:next'), wire('no.value', '@out.tun:stop'), wire('ms.value', 'wait.ms'), wire('@in.tun:prev', '@out.tun:reading')]),
    { match: ['Idle'] }),
    frame('measure', diagram([next('Idle'), no, konst('cmd', 20, 100, STR, 'MEAS:VOLT:DC?'), node('read', 'instr.queryNumber', 160, 100)],
      [wire('next.value', '@out.tun:next'), wire('no.value', '@out.tun:stop'), wire('@in.tun:sess', 'read.session'), wire('cmd.value', 'read.command'),
        wire('read.value', '@out.tun:reading')]), { match: ['Measure'] }),
    frame('stop', diagram([next('Stop'), konst('yes', 20, 60, BOOL, true)],
      [wire('next.value', '@out.tun:next'), wire('yes.value', '@out.tun:stop'), wire('@in.tun:prev', '@out.tun:reading')]), { match: ['Stop'] }),
  ];
  const loop = node('loop', 'loop.while', 240, 80, {
    stopWhen: 'true', tunnels: [{ id: 'sess', dir: 'in', mode: 'value' }, { id: 'sessOut', dir: 'out', mode: 'last' }],
    shifts: [{ id: 'state', type: STATES }, { id: 'reading', type: F64 }],
  }, [frame('f0', diagram([
    node('sm', 'case', 40, 40, { tunnels: [{ id: 'sess', dir: 'in' }, { id: 'prev', dir: 'in' }, { id: 'next', dir: 'out' }, { id: 'stop', dir: 'out' },
      { id: 'reading', dir: 'out' }] }, caseFrames, 'States'),
  ], [
    wire('@in.sr:state', 'sm.select'), wire('@in.tun:sess', 'sm.tun:sess'), wire('@in.sr:reading', 'sm.tun:prev'),
    wire('sm.tun:next', '@out.sr:state'), wire('sm.tun:stop', '@out.stop'), wire('sm.tun:reading', '@out.sr:reading'),
    wire('@in.tun:sess', '@out.tun:sessOut'),
  ]))], 'State machine');
  const main = program('template-state-machine', '{{name}}',
    'A state machine: a While loop carries the next state in a shift register and a Case runs the code for that state. '
    + 'Init goes to Measure, Measure reads the meter and goes to Idle, Idle waits and goes to Stop, Stop ends the loop.',
    [item('reading', 'indicator', 'Reading (V)', F64, 0), item('state', 'indicator', 'Last state', STATES, 0)],
    diagram([
      konst('res', 40, 80, STR, 'DMM'), node('open', 'instr.open', 120, 80), konst('init', 120, 160, STATES, e('Init')), konst('zero', 120, 200, F64, 0),
      loop, node('close', 'instr.close', 780, 80), term('reading', 780, 160), term('state', 780, 220),
    ], [
      wire('res.value', 'open.resource'), wire('open.session', 'loop.tun:sess'), wire('init.value', 'loop.sr:state'), wire('zero.value', 'loop.sr:reading'),
      wire('loop.tun:sessOut', 'close.session'), wire('loop.sr:reading', 'reading.value'), wire('loop.sr:state', 'state.value'),
    ], [{ id: 'n1', x: 40, y: 20, text: 'Add a state: add an item to the state choice, then a frame to the Case.' }]));
  return {
    'template.json': JSON.stringify(meta('State machine', 'A While loop and a Case that step through Init, Idle, Measure and Stop.', 'State Machine'), null, 2) + '\n',
    '{{name}}.lfproj': serializeProject(project(['Main.lfp'])),
    'Main.lfp': serializeProgram(main),
  };
}

// ---- Message handler -----------------------------------------------------------------------

function messageHandler(): Record<string, string> {
  seq = 0;
  row = 0;
  const eventLoop = node('events', 'loop.while', 200, 40, { stopWhen: 'true', tunnels: [{ id: 'q', dir: 'in' }, { id: 'cmds', dir: 'in', mode: 'index' }] },
    [frame('f0', diagram([
      konst('empty', 20, 80, STR, ''), node('bundle', 'rec.bundle', 120, 40, { fields: MSG.k === 'record' ? MSG.fields : [] }),
      node('enq', 'q.enqueue', 260, 40), konst('exit', 120, 140, STR, 'Exit'), node('isExit', 'cmp.eq', 260, 140),
    ], [
      wire('@in.tun:cmds', 'bundle.msg'), wire('empty.value', 'bundle.data'), wire('@in.tun:q', 'enq.queue'), wire('bundle.rec', 'enq.element'),
      wire('@in.tun:cmds', 'isExit.a'), wire('exit.value', 'isExit.b'), wire('isExit.value', '@out.stop'),
    ]))], 'Event loop');
  const handlerFrames: Frame[] = [
    frame('init', diagram([konst('no', 20, 20, BOOL, false)], [wire('no.value', '@out.tun:stop'), wire('@in.tun:prev', '@out.tun:reading')]), { match: ['Init'] }),
    frame('measure', diagram([konst('no', 20, 20, BOOL, false), konst('cmd', 20, 60, STR, 'MEAS:VOLT:DC?'), node('read', 'instr.queryNumber', 160, 40)],
      [wire('no.value', '@out.tun:stop'), wire('@in.tun:sess', 'read.session'), wire('cmd.value', 'read.command'), wire('read.value', '@out.tun:reading')]),
    { match: ['Measure'] }),
    frame('exit', diagram([konst('yes', 20, 20, BOOL, true)], [wire('yes.value', '@out.tun:stop'), wire('@in.tun:prev', '@out.tun:reading')]), { match: ['Exit'] }),
    frame('other', diagram([konst('no', 20, 20, BOOL, false)], [wire('no.value', '@out.tun:stop'), wire('@in.tun:prev', '@out.tun:reading')]), { isDefault: true }),
  ];
  const handler = node('handler', 'loop.while', 200, 340, {
    stopWhen: 'true', tunnels: [{ id: 'q', dir: 'in' }, { id: 'sess', dir: 'in' }, { id: 'qOut', dir: 'out', mode: 'last' }, { id: 'sessOut', dir: 'out', mode: 'last' },
      { id: 'n', dir: 'out', mode: 'last' }],
    shifts: [{ id: 'reading', type: F64 }],
  }, [frame('f0', diagram([
    node('deq', 'q.dequeue', 20, 40), node('unb', 'rec.unbundle', 140, 40, { names: ['msg'] }),
    node('sw', 'case', 260, 20, { tunnels: [{ id: 'sess', dir: 'in' }, { id: 'prev', dir: 'in' }, { id: 'stop', dir: 'out' }, { id: 'reading', dir: 'out' }] },
      handlerFrames, 'Messages'),
  ], [
    wire('@in.tun:q', 'deq.queue'), wire('deq.element', 'unb.rec'), wire('unb.msg', 'sw.select'), wire('@in.tun:sess', 'sw.tun:sess'),
    wire('@in.sr:reading', 'sw.tun:prev'), wire('sw.tun:stop', '@out.stop'), wire('sw.tun:reading', '@out.sr:reading'),
    wire('deq.queueOut', '@out.tun:qOut'), wire('@in.tun:sess', '@out.tun:sessOut'), wire('@in.i', '@out.tun:n'),
  ]))], 'Message handler');
  const main = program('template-message-handler', '{{name}}',
    'A message handler: an event loop puts { msg, data } messages on a queue, and a handler loop takes them off and runs the '
    + 'frame for each msg. The Exit message stops both loops. Replace the command list with your own events.',
    [item('commands', 'control', 'Commands', { k: 'array', of: STR }, ['Init', 'Measure', 'Measure', 'Exit']),
      item('reading', 'indicator', 'Reading (V)', F64, 0), item('handled', 'indicator', 'Messages handled', I32, 0)],
    diagram([
      node('mkq', 'q.create', 40, 200, { type: MSG }), term('commands', 40, 60), eventLoop,
      konst('res', 40, 400, STR, 'DMM'), node('open', 'instr.open', 100, 400), handler,
      node('release', 'q.release', 760, 340), node('close', 'instr.close', 760, 420), term('reading', 760, 500), node('count', 'num.inc', 760, 560),
      term('handled', 860, 560),
    ], [
      wire('mkq.queue', 'events.tun:q'), wire('commands.value', 'events.tun:cmds'), wire('mkq.queue', 'handler.tun:q'),
      wire('res.value', 'open.resource'), wire('open.session', 'handler.tun:sess'),
      wire('handler.tun:qOut', 'release.queue'), wire('handler.tun:sessOut', 'close.session'), wire('handler.sr:reading', 'reading.value'),
      wire('handler.tun:n', 'count.x'), wire('count.value', 'handled.value'),
    ]));
  return {
    'template.json': JSON.stringify(meta('Message handler', 'An event loop that queues messages and a handler loop that runs them, with Exit stopping both.',
      'Message Handler'), null, 2) + '\n',
    '{{name}}.lfproj': serializeProject(project(['Main.lfp'])),
    'Main.lfp': serializeProgram(main),
  };
}

// ---- Workers --------------------------------------------------------------------------------

function workers(): Record<string, string> {
  seq = 0;
  row = 0;
  const worker = program('template-worker', '{{name}} worker',
    'One worker: reads the meter, scales the reading by its index and puts the result on the shared results queue.',
    [item('index', 'control', 'Worker index', I32, 0), item('value', 'indicator', 'Value', F64, 0)],
    diagram([
      konst('qname', 20, 20, STR, 'results'), node('mkq', 'q.create', 120, 20, { type: F64 }),
      konst('res', 20, 100, STR, 'DMM'), node('open', 'instr.open', 120, 100), konst('cmd', 120, 160, STR, 'MEAS:VOLT:DC?'),
      node('read', 'instr.queryNumber', 260, 100), term('index', 260, 200), node('one', 'num.inc', 360, 200), node('scale', 'num.mul', 460, 120),
      node('enq', 'q.enqueue', 580, 40), node('release', 'q.release', 720, 40), node('close', 'instr.close', 580, 160), term('value', 720, 160),
    ], [
      wire('qname.value', 'mkq.name'), wire('res.value', 'open.resource'), wire('open.session', 'read.session'), wire('cmd.value', 'read.command'),
      wire('index.value', 'one.x'), wire('read.value', 'scale.a'), wire('one.value', 'scale.b'),
      wire('mkq.queue', 'enq.queue'), wire('scale.value', 'enq.element'), wire('enq.queueOut', 'release.queue'),
      wire('read.session', 'close.session'), wire('scale.value', 'value.value'),
    ]), { inputs: ['index'], outputs: ['value'] });
  const startLoop = node('starts', 'loop.for', 220, 40, { tunnels: [{ id: 'q', dir: 'in' }, { id: 'jobs', dir: 'out', mode: 'index' }] },
    [frame('f0', diagram([node('start', 'prog.start', 40, 40, { path: 'Worker.lfp' })],
      [wire('@in.i', 'start.in:index'), wire('start.job', '@out.tun:jobs')]))], 'Start workers');
  const waitLoop = node('waits', 'loop.for', 220, 240, { tunnels: [{ id: 'jobs', dir: 'in', mode: 'index' }, { id: 'done', dir: 'out', mode: 'index' }] },
    [frame('f0', diagram([node('wait', 'prog.wait', 40, 40, { path: 'Worker.lfp' })],
      [wire('@in.tun:jobs', 'wait.job'), wire('wait.out:value', '@out.tun:done')]))], 'Wait for workers');
  const collect = node('collect', 'loop.for', 220, 440, {
    tunnels: [{ id: 'q', dir: 'in' }, { id: 'after', dir: 'in' }, { id: 'vals', dir: 'out', mode: 'index' }, { id: 'qOut', dir: 'out', mode: 'last' }],
  }, [frame('f0', diagram([node('deq', 'q.dequeue', 40, 40)], [wire('@in.tun:q', 'deq.queue'), wire('deq.element', '@out.tun:vals'),
    wire('deq.queueOut', '@out.tun:qOut')]))], 'Collect results');
  const main = program('template-workers', '{{name}}',
    'Workers: the main program starts N copies of Worker without waiting, each puts its result on a shared queue named '
    + '"results", then the main program waits for every job and takes N results off the queue.',
    [item('n', 'control', 'Workers', I32, 3), item('results', 'indicator', 'Results', { k: 'array', of: F64 }, []),
      item('returned', 'indicator', 'Returned values', { k: 'array', of: F64 }, [])],
    diagram([
      konst('qname', 20, 20, STR, 'results'), node('mkq', 'q.create', 100, 20, { type: F64 }), term('n', 20, 120),
      startLoop, waitLoop, collect, node('sort', 'arr.sort', 760, 440), node('release', 'q.release', 760, 520), term('results', 900, 440),
      term('returned', 900, 240),
    ], [
      wire('qname.value', 'mkq.name'), wire('mkq.queue', 'starts.tun:q'), wire('n.value', 'starts.count'),
      wire('starts.tun:jobs', 'waits.tun:jobs'), wire('waits.tun:done', 'returned.value'),
      wire('mkq.queue', 'collect.tun:q'), wire('waits.tun:done', 'collect.tun:after'), wire('n.value', 'collect.count'),
      wire('collect.tun:vals', 'sort.arr'), wire('sort.arr', 'results.value'), wire('collect.tun:qOut', 'release.queue'),
    ]));
  return {
    'template.json': JSON.stringify(meta('Workers', 'A main program that starts N workers in the background and collects their results from one queue.',
      'Workers'), null, 2) + '\n',
    '{{name}}.lfproj': serializeProject(project(['Main.lfp', 'Worker.lfp'])),
    'Main.lfp': serializeProgram(main),
    'Worker.lfp': serializeProgram(worker),
  };
}

/** Every template folder name with its files. */
export function templateSources(): Record<string, Record<string, string>> {
  return {
    'state-machine.lftpl': stateMachine(),
    'message-handler.lftpl': messageHandler(),
    'worker.lftpl': workers(),
  };
}

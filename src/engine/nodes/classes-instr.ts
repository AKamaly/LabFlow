// Instrument class nodes: one stable set of operations per instrument kind (DMM, power supply, scope,
// function generator, electronic load). Each call goes through the session's driver file, which is picked
// by the instrument's *IDN? reply. Every node has errIn and errOut and passes the session on.
// Error codes: 5601 no driver matches, 5602 the driver lacks the operation, 5603 a reply could not be read,
// 5604 an input value the instrument cannot take, 5102 session missing or closed, 5104 instrument I/O failed.
import { z } from 'zod';
import type { Waveform } from '../../shared/types/datatype';
import { DriverError, driverFor, runOp, BAD_VALUE, type Params } from '../../io/drivers/runtime';
import {
  DMM_FUNCTIONS, DMM_UNITS, ELOAD_MODES, FGEN_SHAPES, SCOPE_COUPLINGS, type DriverClass, type DmmFunction,
} from '../../io/drivers/schema';
import type { NodeContext, NodeDef, NodeRegistry, PortDef } from '../registry';
import { ERR_IN, ERR_OUT, NodeError, guarded } from './errflow';
import { updateSessionIdn } from './session-log';

const F = { k: 'f64' } as const;
const B = { k: 'bool' } as const;
const SESSION: PortDef = { id: 'session', label: 'session', type: { k: 'session' } };
const CHANNEL: PortDef = { id: 'channel', label: 'channel', type: F, optional: true, default: 1 };
const ON: PortDef = { id: 'on', label: 'on', type: B, optional: true, default: true };

type In = Record<string, unknown>;
const chain = (i: In) => ({ session: typeof i.session === 'string' ? i.session : '' });

function sessionId(i: In): string {
  const s = i.session;
  if (typeof s !== 'string' || s === '') throw new NodeError(5102, 'No open instrument session');
  return s;
}

function channel(i: In): number {
  const c = i.channel === undefined ? 1 : Number(i.channel);
  if (!Number.isInteger(c) || c < 1) throw new NodeError(BAD_VALUE, `Channel ${String(i.channel)} is not a whole number from 1`);
  return c;
}

/** A required numeric input. */
function num(i: In, id: string, label = id): number {
  const v = Number(i[id]);
  if (i[id] === undefined || i[id] === null || !Number.isFinite(v)) throw new NodeError(BAD_VALUE, `${label} needs a number, got ${String(i[id])}`);
  return v;
}

/** An optional numeric input: undefined when unwired or not a finite number, so its command line is left out. */
const opt = (v: unknown): number | undefined => (v === undefined || v === null || !Number.isFinite(Number(v)) ? undefined : Number(v));

interface Call { ctx: NodeContext; id: string; run(op: string, params?: Params): Promise<unknown>; state: Record<string, unknown> }

/** Finds the session's driver for `cls`, then runs `body`. Failures become error values with their own codes. */
async function withDriver(i: In, ctx: NodeContext, cls: DriverClass, body: (c: Call) => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
  const id = sessionId(i);
  try {
    const { driver, state, idn } = await driverFor(ctx.sessions, id, cls, ctx.signal);
    updateSessionIdn(ctx.runId, id, idn);   // the report footer learns the IDN if instr.open did not know it
    return await body({ ctx, id, state, run: (op, params = {}) => runOp(ctx.sessions, id, driver, op, params, ctx.signal) });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e;
    if (e instanceof NodeError) throw e;
    if (e instanceof DriverError) throw new NodeError(e.code, e.message);
    const msg = e instanceof Error ? e.message : String(e);
    if (/not open|closed|unknown instrument session|unknown session/i.test(msg)) throw new NodeError(5102, `Session ${id} is closed or unknown: ${msg}`);
    throw new NodeError(5104, msg);
  }
}

function classNode<C>(def: Omit<NodeDef<C>, 'category' | 'effects' | 'evaluate'> & {
  cls: DriverClass; fallback: Record<string, unknown>;
  call(c: Call, i: In, cfg: C): Promise<Record<string, unknown>>;
}): NodeDef<C> {
  const { cls, fallback, call, ...rest } = def;
  return {
    ...rest, category: 'Instruments', effects: 'instrument',
    evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, 5104, { ...chain(i), ...fallback }, () =>
      withDriver(i, ctx, cls, async (c) => ({ ...chain(i), ...(await call(c, i, cfg)) }))),
  };
}

// ---- DMM -------------------------------------------------------------------

const dmmConfigure = classNode<{ function: DmmFunction }>({
  kind: 'dmm.configure', title: 'DMM Configure', aliases: ['multimeter', 'dmm', 'configure dmm', 'set range', 'nplc', 'measure voltage'], glyph: 'DMM',
  inputs: [SESSION, { id: 'range', label: 'range (0 = auto)', type: F, optional: true, default: 0 },
    { id: 'nplc', label: 'NPLC (0 = keep)', type: F, optional: true, default: 0 }, ERR_IN],
  outputs: [SESSION, ERR_OUT],
  config: z.object({ function: z.enum(DMM_FUNCTIONS).default('vdc') }),
  doc: 'Sets what a multimeter measures: DC or AC volts, DC or AC amps, 2-wire or 4-wire resistance, or frequency. A range of 0 lets the meter choose its own range; any other value fixes the range in the function\'s unit. NPLC sets the integration time in power-line cycles, where the function has one; 0 leaves it as it is. The commands come from the instrument\'s driver file.',
  cls: 'dmm', fallback: {},
  call: async (c, i, cfg) => {
    const range = opt(i.range);
    const nplc = opt(i.nplc);
    const params: Params = { nplc: nplc !== undefined && nplc > 0 ? nplc : undefined };
    const fixed = range !== undefined && range > 0;
    const autoOp = `configure.${cfg.function}.auto`;
    // `${fn}.auto` when the driver has it; otherwise the fixed-range operation with AUTO as its range.
    try {
      if (fixed) await c.run(`configure.${cfg.function}`, { ...params, range });
      else await c.run(autoOp, params);
    } catch (e) {
      if (!fixed && e instanceof DriverError && e.code === 5602) await c.run(`configure.${cfg.function}`, { ...params, range: 'AUTO' });
      else throw e;
    }
    c.state.dmmFunction = cfg.function;
    return {};
  },
});

const dmmRead = classNode<Record<string, never>>({
  kind: 'dmm.read', title: 'DMM Read', aliases: ['multimeter', 'dmm read', 'measure', 'read voltage', 'read current', 'read resistance'], glyph: 'DMM',
  inputs: [SESSION, ERR_IN],
  outputs: [SESSION, { id: 'value', label: 'value', type: F }, { id: 'unit', label: 'unit', type: { k: 'string' } }, ERR_OUT],
  doc: 'Takes one reading with the multimeter\'s current setup and gives the value with its unit (V, A, Ω or Hz). The unit is known after DMM Configure on the same session; otherwise it is empty. When the reply holds no number, the value is NaN and the error carries code 5603.',
  cls: 'dmm', fallback: { value: Number.NaN, unit: '' },
  call: async (c) => {
    const value = (await c.run('read')) as number;
    const fn = c.state.dmmFunction as DmmFunction | undefined;
    return { value, unit: fn ? DMM_UNITS[fn] : '' };
  },
});

// ---- power supply ---------------------------------------------------------------

const psuSet = classNode<Record<string, never>>({
  kind: 'psu.set', title: 'Power Supply Set', aliases: ['power supply', 'psu', 'set voltage', 'set current', 'current limit', 'source'], glyph: 'PSU',
  inputs: [SESSION, CHANNEL, { id: 'volts', label: 'volts', type: F }, { id: 'amps', label: 'current limit (A)', type: F }, ERR_IN],
  outputs: [SESSION, ERR_OUT],
  doc: 'Sets one output of a power supply to a voltage and a current limit. It does not switch the output on; use Power Supply Output for that.',
  cls: 'psu', fallback: {},
  call: async (c, i) => {
    await c.run('set', { channel: channel(i), volts: num(i, 'volts'), amps: num(i, 'amps', 'current limit') });
    return {};
  },
});

const psuOutput = classNode<Record<string, never>>({
  kind: 'psu.output', title: 'Power Supply Output', aliases: ['power supply', 'psu', 'output on', 'output off', 'enable output'], glyph: 'PSU',
  inputs: [SESSION, CHANNEL, ON, ERR_IN],
  outputs: [SESSION, ERR_OUT],
  doc: 'Switches one output of a power supply on or off.',
  cls: 'psu', fallback: {},
  call: async (c, i) => {
    await c.run(i.on === false ? 'output.off' : 'output.on', { channel: channel(i) });
    return {};
  },
});

const psuMeasure = classNode<Record<string, never>>({
  kind: 'psu.measure', title: 'Power Supply Measure', aliases: ['power supply', 'psu', 'measure voltage', 'measure current', 'readback'], glyph: 'PSU',
  inputs: [SESSION, CHANNEL, ERR_IN],
  outputs: [SESSION, { id: 'volts', label: 'volts', type: F }, { id: 'amps', label: 'amps', type: F }, ERR_OUT],
  doc: 'Reads back the voltage and current a power supply output is delivering, as the supply measures them.',
  cls: 'psu', fallback: { volts: Number.NaN, amps: Number.NaN },
  call: async (c, i) => {
    const ch = channel(i);
    return { volts: await c.run('measure.volts', { channel: ch }), amps: await c.run('measure.amps', { channel: ch }) };
  },
});

// ---- oscilloscope -----------------------------------------------------------------

const scopeConfigure = classNode<{ coupling: (typeof SCOPE_COUPLINGS)[number] }>({
  kind: 'scope.configure', title: 'Scope Configure', aliases: ['oscilloscope', 'scope', 'volts per division', 'timebase', 'trigger level', 'coupling'], glyph: 'SCP',
  inputs: [SESSION, CHANNEL, { id: 'vdiv', label: 'V/div', type: F, optional: true }, { id: 'timebase', label: 's/div', type: F, optional: true },
    { id: 'trigger', label: 'trigger level (V)', type: F, optional: true }, ERR_IN],
  outputs: [SESSION, ERR_OUT],
  config: z.object({ coupling: z.enum(SCOPE_COUPLINGS).default('dc') }),
  doc: 'Sets up one oscilloscope channel: volts per division, input coupling, seconds per division and the edge trigger level. Inputs left unwired are not sent, so the scope keeps its own setting for them.',
  cls: 'scope', fallback: {},
  call: async (c, i, cfg) => {
    await c.run('configure', { channel: channel(i), vdiv: opt(i.vdiv), timebase: opt(i.timebase), trigger: opt(i.trigger), coupling: cfg.coupling });
    return {};
  },
});

const scopeAcquire = classNode<Record<string, never>>({
  kind: 'scope.acquire', title: 'Scope Acquire', aliases: ['oscilloscope', 'scope', 'capture', 'waveform', 'read waveform'], glyph: 'SCP',
  inputs: [SESSION, CHANNEL, ERR_IN],
  outputs: [SESSION, { id: 'waveform', label: 'waveform', type: { k: 'waveform' } }, ERR_OUT],
  doc: 'Reads the waveform on one oscilloscope channel. The sample interval comes from the scope when its driver can ask for it; otherwise dt is 1, one unit per sample.',
  cls: 'scope', fallback: { waveform: { t0: 0, dt: 1, y: [] } satisfies Waveform },
  call: async (c, i) => {
    const ch = channel(i);
    const raw = await c.run('acquire', { channel: ch });
    const y = Array.isArray(raw) ? raw : [Number(raw)];
    let dt = 1;
    try {
      const d = Number(await c.run('acquire.dt', { channel: ch }));
      if (Number.isFinite(d) && d > 0) dt = d;
    } catch (e) {
      if (!(e instanceof DriverError && e.code === 5602)) throw e;
    }
    const waveform: Waveform = { t0: 0, dt, y };
    return { waveform };
  },
});

// ---- function generator ---------------------------------------------------------

const fgenSet = classNode<{ shape: (typeof FGEN_SHAPES)[number] }>({
  kind: 'fgen.set', title: 'Function Generator Set', aliases: ['function generator', 'fgen', 'signal generator', 'awg', 'frequency', 'amplitude'], glyph: 'FG',
  inputs: [SESSION, CHANNEL, { id: 'frequency', label: 'frequency (Hz)', type: F }, { id: 'amplitude', label: 'amplitude (Vpp)', type: F },
    { id: 'offset', label: 'offset (V)', type: F, optional: true, default: 0 }, ERR_IN],
  outputs: [SESSION, ERR_OUT],
  config: z.object({ shape: z.enum(FGEN_SHAPES).default('sine') }),
  doc: 'Sets one function generator channel to a shape, frequency, peak-to-peak amplitude and DC offset. It does not switch the output on; use Function Generator Output for that.',
  cls: 'fgen', fallback: {},
  call: async (c, i, cfg) => {
    await c.run('set', { channel: channel(i), shape: cfg.shape, frequency: num(i, 'frequency'), amplitude: num(i, 'amplitude'), offset: opt(i.offset) ?? 0 });
    return {};
  },
});

const fgenOutput = classNode<Record<string, never>>({
  kind: 'fgen.output', title: 'Function Generator Output', aliases: ['function generator', 'fgen', 'output on', 'output off'], glyph: 'FG',
  inputs: [SESSION, CHANNEL, ON, ERR_IN],
  outputs: [SESSION, ERR_OUT],
  doc: 'Switches one function generator output on or off.',
  cls: 'fgen', fallback: {},
  call: async (c, i) => {
    await c.run(i.on === false ? 'output.off' : 'output.on', { channel: channel(i) });
    return {};
  },
});

// ---- electronic load ----------------------------------------------------------------

const eloadSet = classNode<{ mode: (typeof ELOAD_MODES)[number] }>({
  kind: 'eload.set', title: 'Electronic Load Set', aliases: ['electronic load', 'eload', 'dc load', 'constant current', 'constant voltage', 'sink'], glyph: 'LD',
  inputs: [SESSION, { id: 'setpoint', label: 'setpoint', type: F }, ERR_IN],
  outputs: [SESSION, ERR_OUT],
  config: z.object({ mode: z.enum(ELOAD_MODES).default('cc') }),
  doc: 'Sets an electronic load to constant current (A), constant voltage (V), constant resistance (Ω) or constant power (W), with the setpoint in that unit. It does not switch the input on; use Electronic Load Input for that.',
  cls: 'eload', fallback: {},
  call: async (c, i, cfg) => {
    await c.run(`set.${cfg.mode}`, { value: num(i, 'setpoint') });
    return {};
  },
});

const eloadInput = classNode<Record<string, never>>({
  kind: 'eload.input', title: 'Electronic Load Input', aliases: ['electronic load', 'eload', 'input on', 'input off', 'start sinking'], glyph: 'LD',
  inputs: [SESSION, ON, ERR_IN],
  outputs: [SESSION, ERR_OUT],
  doc: 'Switches an electronic load\'s input on, so it starts drawing current, or off.',
  cls: 'eload', fallback: {},
  call: async (c, i) => {
    await c.run(i.on === false ? 'input.off' : 'input.on');
    return {};
  },
});

const eloadMeasure = classNode<Record<string, never>>({
  kind: 'eload.measure', title: 'Electronic Load Measure', aliases: ['electronic load', 'eload', 'measure voltage', 'measure current'], glyph: 'LD',
  inputs: [SESSION, ERR_IN],
  outputs: [SESSION, { id: 'volts', label: 'volts', type: F }, { id: 'amps', label: 'amps', type: F }, ERR_OUT],
  doc: 'Reads the voltage across an electronic load and the current it draws, as the load measures them.',
  cls: 'eload', fallback: { volts: Number.NaN, amps: Number.NaN },
  call: async (c) => ({ volts: await c.run('measure.volts'), amps: await c.run('measure.amps') }),
});

export const CLASS_NODES = [dmmConfigure, dmmRead, psuSet, psuOutput, psuMeasure, scopeConfigure, scopeAcquire, fgenSet, fgenOutput, eloadSet, eloadInput, eloadMeasure];

export function registerClassInstruments(reg: NodeRegistry): void {
  for (const d of CLASS_NODES) reg.register(d);
}

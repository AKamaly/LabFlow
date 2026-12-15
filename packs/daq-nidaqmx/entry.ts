// NI-DAQmx pack (experimental, untested on real hardware). Nodes: daq-nidaqmx/devices, createTask, createAIVoltage,
// createAOVoltage, createDigitalLine, createCounterEdgeCount, configureSampleClock, start, stop, waitUntilDone,
// readAnalog, writeAnalog, readDigital, writeDigital, readCounter, clear. The driver is ./daqmx.ts; the guide is
// docs/DAQ.md. Windows and Linux only: NI ships no DAQmx driver for macOS.
import { z } from 'zod';
import type { ErrorValue, Waveform } from '../../src/shared/types/datatype';
import { ERR_IN, ERR_OUT, guarded, mkErr, noErr } from '../../src/engine/nodes/errflow';
import { recordSession } from '../../src/engine/nodes/session-log';
import type { NodeDef, PortDef } from '../../src/engine/registry';
import { definePack } from '../../src/engine/packs/sdk';
import { DAQ_ERR, DaqError } from '../../src/io/daq/types';
import {
  COUNT_DIRECTION, DaqmxTasks, EDGE, LINE_GROUPING, SAMPLE_MODE, TERMINAL_CONFIG, VOLTS, createTask, daqmxTasks, listDevices, openDaqmx,
} from './daqmx';

const SESSION: PortDef = { id: 'session', label: 'task', type: { k: 'session' } };
const F64 = { k: 'f64' } as const;
const ANY = { any: true } as const;
const LIST_STR = { k: 'array', of: { k: 'string' } } as const;
const GRID = { k: 'array', of: { k: 'array', of: F64 } } as const;

const enumOf = <T extends Record<string, number>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

/** Channel text such as "Dev1/ai0:3, Dev1/ai5", or a list of names, as the one comma-separated text DAQmx takes. */
export function channelText(v: unknown, what = 'channel'): string {
  let parts: string[];
  if (typeof v === 'string') parts = v.split(/[,;\n]+/);
  else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) parts = v as string[];
  else throw new DaqError(DAQ_ERR.input, `Give ${what} names as text such as "Dev1/ai0:3", or as a list of text.`);
  parts = parts.map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new DaqError(DAQ_ERR.input, `Name at least one ${what}.`);
  return parts.join(', ');
}

const num = (v: unknown, what: string): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new DaqError(DAQ_ERR.input, `${what} must be a number.`);
  return n;
};
const positiveInt = (v: unknown, what: string): number => {
  const n = num(v, what);
  if (!Number.isInteger(n) || n < 1) throw new DaqError(DAQ_ERR.input, `${what} must be a whole number above 0.`);
  return n;
};
/** A timeout in seconds. -1 waits forever (DAQmx_Val_WaitInfinitely). */
const timeoutOf = (v: unknown): number => {
  const n = num(v ?? 10, 'timeout');
  if (n < 0 && n !== -1) throw new DaqError(DAQ_ERR.input, 'timeout must be 0 or more seconds, or -1 to wait without limit.');
  return n;
};

/**
 * Channel-major data for a write: a number (one sample on every channel), a flat list (split evenly over the
 * channels, the layout DAQmx uses), or one list per channel. Returns the flat values and the values per channel.
 */
export function channelMajor(v: unknown, chans: number): { flat: number[]; per: number } {
  const scalar = (x: unknown): number => (typeof x === 'boolean' ? Number(x) : (x as number));
  const bad = () => new DaqError(DAQ_ERR.input, 'Give data as a number, a list of numbers, or one list of numbers per channel.');
  if (typeof v === 'number' || typeof v === 'boolean') return { flat: Array(chans).fill(scalar(v)), per: 1 };
  if (!Array.isArray(v) || !v.length) throw bad();
  if (v.every((x) => Array.isArray(x))) {
    const rows = v as unknown[][];
    if (rows.length !== chans) throw new DaqError(DAQ_ERR.input, `The task has ${chans} channels, but data has ${rows.length} lists.`);
    const per = rows[0].length;
    if (!per || rows.some((r) => r.length !== per)) throw new DaqError(DAQ_ERR.input, 'Every channel needs the same number of samples, and at least one.');
    const flat = rows.flat().map(scalar);
    if (!flat.every((x) => typeof x === 'number' && Number.isFinite(x))) throw bad();
    return { flat, per };
  }
  const flat = v.map(scalar);
  if (!flat.every((x) => typeof x === 'number' && Number.isFinite(x))) throw bad();
  if (flat.length % chans) throw new DaqError(DAQ_ERR.input, `${flat.length} values do not split evenly over ${chans} channels.`);
  return { flat: flat as number[], per: flat.length / chans };
}

export function daqmxNodes(table: DaqmxTasks = daqmxTasks): NodeDef<any>[] {
  const aliases = (...more: string[]) => [...more, 'daqmx', 'ni', 'ni-daqmx', 'daq', 'data acquisition'];
  const base = { category: 'Instruments' as const, effects: 'instrument' as const };
  const chain = (i: Record<string, unknown>) => ({ session: typeof i.session === 'string' ? i.session : '' });
  const task = (i: Record<string, unknown>) => table.task(i.session);
  const experimental = 'Experimental: written from NI\'s public DAQmx C API and tested only against a fake library, not on real hardware. ';
  const libraryConfig = z.object({ library: z.string().default('') });

  const devices: NodeDef<{ library: string }> = {
    ...base, kind: 'devices', title: 'NI-DAQmx Devices', glyph: 'DEV', aliases: aliases('list devices', 'device names', 'find devices', 'nidaqmx devices'),
    inputs: [ERR_IN], outputs: [{ id: 'names', label: 'device names', type: LIST_STR }, { id: 'products', label: 'product types', type: LIST_STR }, ERR_OUT],
    config: libraryConfig,
    doc: `${experimental}Lists the devices the NI-DAQmx driver knows about (chassis, modules and simulated devices made in NI MAX), `
      + 'with the product type of each, so you can pick names such as Dev1. Needs NI-DAQmx on Windows or Linux. '
      + 'library is an optional path to the driver file, used when it is not in the standard place.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, { names: [], products: [] }, async () => {
      const list = await listDevices(openDaqmx(config.library), ctx.signal);
      return { names: list.map((d) => d.name), products: list.map((d) => d.product) };
    }),
  };

  const create: NodeDef<{ library: string }> = {
    ...base, kind: 'createTask', title: 'NI-DAQmx Create Task', glyph: 'TSK', aliases: aliases('new task', 'open daqmx', 'daqmx create task'),
    inputs: [{ id: 'name', label: 'task name', type: { k: 'string' }, optional: true, default: '' }, ERR_IN],
    outputs: [SESSION, ERR_OUT],
    config: libraryConfig,
    doc: `${experimental}Creates an empty DAQmx task and gives a session for the other NI-DAQmx nodes. Add channels to it, `
      + 'configure timing, start it, read or write, then stop and clear it. Leave task name empty for an unnamed task. '
      + 'Every task a run creates is cleared when the run ends or is aborted. Needs NI-DAQmx on Windows or Linux; on macOS it fails with error 5801.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.open, { session: '' }, async () => {
      const name = String(i.name ?? '').trim();
      const t = await createTask(openDaqmx(config.library), name, ctx.signal);
      const id = table.add(t, ctx);
      recordSession(ctx.runId, id, { resource: `NI-DAQmx task ${name || id}`, idn: 'NI,DAQmx task,', simulated: false });
      return { session: id };
    }),
  };

  const aiVoltage: NodeDef<{ terminal: keyof typeof TERMINAL_CONFIG }> = {
    ...base, kind: 'createAIVoltage', title: 'NI-DAQmx Create AI Voltage Channel', glyph: 'AIv', aliases: aliases('analog input channel', 'add ai channel', 'voltage input'),
    inputs: [SESSION, { id: 'channels', label: 'channels', type: ANY, optional: true, default: 'Dev1/ai0' },
      { id: 'min', label: 'min (V)', type: F64, optional: true, default: -10 }, { id: 'max', label: 'max (V)', type: F64, optional: true, default: 10 }, ERR_IN],
    outputs: [SESSION, ERR_OUT],
    config: z.object({ terminal: z.enum(enumOf(TERMINAL_CONFIG)).default('DEFAULT') }),
    doc: `${experimental}Adds analog voltage input channels to the task, for example Dev1/ai0, a range such as Dev1/ai0:3, or a list. `
      + 'min and max are the expected signal limits in volts; the device picks the smallest range that covers them. '
      + 'terminal is the input wiring: DEFAULT lets the device decide, or RSE, NRSE, DIFF or PSEUDO_DIFF.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      await task(i).addChannels('ai', 'createAIVoltage', [channelText(i.channels), '', TERMINAL_CONFIG[config.terminal],
        num(i.min ?? -10, 'min'), num(i.max ?? 10, 'max'), VOLTS, null], ctx.signal);
      return chain(i);
    }),
  };

  const aoVoltage: NodeDef = {
    ...base, kind: 'createAOVoltage', title: 'NI-DAQmx Create AO Voltage Channel', glyph: 'AOv', aliases: aliases('analog output channel', 'add ao channel', 'voltage output'),
    inputs: [SESSION, { id: 'channels', label: 'channels', type: ANY, optional: true, default: 'Dev1/ao0' },
      { id: 'min', label: 'min (V)', type: F64, optional: true, default: -10 }, { id: 'max', label: 'max (V)', type: F64, optional: true, default: 10 }, ERR_IN],
    outputs: [SESSION, ERR_OUT],
    doc: `${experimental}Adds analog voltage output channels to the task, for example Dev1/ao0. min and max are the output limits in volts.`,
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      await task(i).addChannels('ao', 'createAOVoltage', [channelText(i.channels), '', num(i.min ?? -10, 'min'), num(i.max ?? 10, 'max'), VOLTS, null], ctx.signal);
      return chain(i);
    }),
  };

  const digitalLine: NodeDef<{ direction: 'input' | 'output'; grouping: keyof typeof LINE_GROUPING }> = {
    ...base, kind: 'createDigitalLine', title: 'NI-DAQmx Create DI/DO Line', glyph: 'DIO', aliases: aliases('digital line', 'digital input channel', 'digital output channel', 'add di channel', 'add do channel'),
    inputs: [SESSION, { id: 'lines', label: 'lines', type: ANY, optional: true, default: 'Dev1/port0/line0' }, ERR_IN],
    outputs: [SESSION, ERR_OUT],
    config: z.object({ direction: z.enum(['input', 'output']).default('input'), grouping: z.enum(enumOf(LINE_GROUPING)).default('PER_LINE') }),
    doc: `${experimental}Adds digital lines to the task as inputs or outputs, for example Dev1/port0/line0 or Dev1/port0/line0:7. `
      + 'grouping PER_LINE makes one channel for each line, which is what Read and Write Digital Lines expect for single lines; '
      + 'ALL_LINES makes one channel of all the lines. A task is either all inputs or all outputs.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      const out = config.direction === 'output';
      await task(i).addChannels(out ? 'do' : 'di', out ? 'createDO' : 'createDI', [channelText(i.lines, 'line'), '', LINE_GROUPING[config.grouping]], ctx.signal);
      return chain(i);
    }),
  };

  const counter: NodeDef<{ edge: keyof typeof EDGE; direction: keyof typeof COUNT_DIRECTION; initial: number }> = {
    ...base, kind: 'createCounterEdgeCount', title: 'NI-DAQmx Create Counter Edge Count', glyph: 'CTR', aliases: aliases('counter input', 'count edges', 'edge counter', 'frequency counter'),
    inputs: [SESSION, { id: 'counter', label: 'counter', type: { k: 'string' }, optional: true, default: 'Dev1/ctr0' }, ERR_IN],
    outputs: [SESSION, ERR_OUT],
    config: z.object({ edge: z.enum(enumOf(EDGE)).default('RISING'), direction: z.enum(enumOf(COUNT_DIRECTION)).default('UP'), initial: z.number().int().min(0).default(0) }),
    doc: `${experimental}Adds a counter that counts edges on its input, for example Dev1/ctr0. edge picks rising or falling edges, `
      + 'direction counts UP, DOWN or EXTERNAL (a pin decides), and initial is the starting count. Read the count with Read Counter.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      await task(i).addChannels('ci', 'createCIEdges', [channelText(i.counter, 'counter'), '', EDGE[config.edge], config.initial, COUNT_DIRECTION[config.direction]], ctx.signal);
      return chain(i);
    }),
  };

  const clock: NodeDef<{ mode: keyof typeof SAMPLE_MODE; edge: keyof typeof EDGE }> = {
    ...base, kind: 'configureSampleClock', title: 'NI-DAQmx Configure Sample Clock Timing', glyph: 'CLK', aliases: aliases('timing', 'sample rate', 'cfg samp clk timing', 'hardware timed'),
    inputs: [SESSION, { id: 'source', label: 'clock source', type: { k: 'string' }, optional: true, default: '' },
      { id: 'rate', label: 'rate (S/s)', type: F64, optional: true, default: 1000 },
      { id: 'samples', label: 'samples per channel', type: F64, optional: true, default: 1000 }, ERR_IN],
    outputs: [SESSION, { id: 'rate', label: 'actual rate (S/s)', type: F64 }, ERR_OUT],
    config: z.object({ mode: z.enum(enumOf(SAMPLE_MODE)).default('FINITE'), edge: z.enum(enumOf(EDGE)).default('RISING') }),
    doc: `${experimental}Sets hardware-timed sampling for the task. Leave clock source empty to use the device's own clock. `
      + 'mode FINITE acquires samples per channel and stops; CONTINUOUS runs until stopped, and then samples per channel only sizes the buffer. '
      + 'actual rate is the rate the driver chose, which can differ a little from the one asked for.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, { ...chain(i), rate: 0 }, async () => {
      const rate = num(i.rate ?? 1000, 'rate');
      if (!(rate > 0)) throw new DaqError(DAQ_ERR.input, 'rate must be above 0.');
      const actual = await task(i).configureTiming(String(i.source ?? '').trim(), rate, config.mode, config.edge, positiveInt(i.samples ?? 1000, 'samples per channel'), ctx.signal);
      return { ...chain(i), rate: actual };
    }),
  };

  const start: NodeDef = {
    ...base, kind: 'start', title: 'NI-DAQmx Start Task', glyph: 'TS▶', aliases: aliases('start acquisition', 'start generation', 'daqmx start'),
    inputs: [SESSION, ERR_IN], outputs: [SESSION, ERR_OUT],
    doc: `${experimental}Starts the task. Tasks with no timing, and reads and writes that start the task themselves, do not need it.`,
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      await task(i).simple('start', ctx.signal);
      return chain(i);
    }),
  };

  const stop: NodeDef = {
    ...base, kind: 'stop', title: 'NI-DAQmx Stop Task', glyph: 'TS■', aliases: aliases('stop acquisition', 'daqmx stop'),
    inputs: [SESSION, ERR_IN], outputs: [SESSION, ERR_OUT],
    doc: `${experimental}Stops the task and leaves it configured, so it can be started again. Use Clear Task to release it.`,
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      await task(i).simple('stop', ctx.signal);
      return chain(i);
    }),
  };

  const waitDone: NodeDef = {
    ...base, kind: 'waitUntilDone', title: 'NI-DAQmx Wait Until Done', glyph: 'TSw', aliases: aliases('wait until task done', 'finite acquisition done'),
    inputs: [SESSION, { id: 'timeout', label: 'timeout (s)', type: F64, optional: true, default: 10 }, ERR_IN], outputs: [SESSION, ERR_OUT],
    doc: `${experimental}Waits for a finite task, such as a finite acquisition or a finite write, to finish. timeout is in seconds; -1 waits without limit.`,
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      await task(i).waitUntilDone(timeoutOf(i.timeout), ctx.signal);
      return chain(i);
    }),
  };

  const readAnalog: NodeDef = {
    ...base, kind: 'readAnalog', title: 'NI-DAQmx Read Analog F64', glyph: 'AIr', aliases: aliases('read voltage', 'acquire', 'analog read', 'read waveform'),
    inputs: [SESSION, { id: 'samples', label: 'samples per channel', type: F64, optional: true, default: 1 },
      { id: 'timeout', label: 'timeout (s)', type: F64, optional: true, default: 10 }, ERR_IN],
    outputs: [SESSION, { id: 'data', label: 'data', type: GRID }, { id: 'waveforms', label: 'waveforms', type: { k: 'array', of: { k: 'waveform' } } },
      { id: 'first', label: 'first value', type: F64 }, ERR_OUT],
    doc: `${experimental}Reads samples per channel from every analog input channel of the task, in volts. data is a list with one list of samples `
      + 'for each channel, in the order the channels were added. waveforms is the same data with dt = 1 / the sample clock rate (1 s when the task has no sample clock). '
      + 'first value is the first sample of the first channel, handy for a single reading. Waits up to timeout seconds for the samples; -1 waits without limit.',
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, { ...chain(i), data: [], waveforms: [], first: 0 }, async () => {
      const t = task(i);
      const data = await t.readAnalog(positiveInt(i.samples ?? 1, 'samples per channel'), timeoutOf(i.timeout), ctx.signal);
      const t0 = ctx.clock.now();
      const dt = t.rate && t.rate > 0 ? 1 / t.rate : 1;
      const waveforms: Waveform[] = data.map((y) => ({ t0, dt, y }));
      return { ...chain(i), data, waveforms, first: data[0]?.[0] ?? 0 };
    }),
  };

  const writeAnalog: NodeDef<{ autoStart: boolean }> = {
    ...base, kind: 'writeAnalog', title: 'NI-DAQmx Write Analog F64', glyph: 'AOw', aliases: aliases('write voltage', 'analog write', 'generate waveform', 'set voltage'),
    inputs: [SESSION, { id: 'data', label: 'data (V)', type: ANY, optional: true, default: 0 },
      { id: 'timeout', label: 'timeout (s)', type: F64, optional: true, default: 10 }, ERR_IN],
    outputs: [SESSION, { id: 'written', label: 'samples written per channel', type: F64 }, ERR_OUT],
    config: z.object({ autoStart: z.boolean().default(true) }),
    doc: `${experimental}Writes volts to every analog output channel of the task. data is one number (one sample on every channel), `
      + 'a list of numbers (split evenly over the channels, the first channel first), or one list of samples per channel. '
      + 'autoStart starts the task by itself when it is not started yet, which is what a single update needs.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, { ...chain(i), written: 0 }, async () => {
      const t = task(i);
      const { flat, per } = channelMajor(i.data, await t.numChans(ctx.signal));
      return { ...chain(i), written: await t.writeAnalog(flat, per, config.autoStart, timeoutOf(i.timeout), ctx.signal) };
    }),
  };

  const readDigital: NodeDef = {
    ...base, kind: 'readDigital', title: 'NI-DAQmx Read Digital Lines', glyph: 'DIr', aliases: aliases('read digital', 'digital read', 'read lines'),
    inputs: [SESSION, { id: 'samples', label: 'samples per channel', type: F64, optional: true, default: 1 },
      { id: 'timeout', label: 'timeout (s)', type: F64, optional: true, default: 10 }, ERR_IN],
    outputs: [SESSION, { id: 'data', label: 'data', type: GRID }, { id: 'first', label: 'first value', type: F64 }, ERR_OUT],
    doc: `${experimental}Reads samples per channel from the digital input channels of the task. data is a list with one list of 0 and 1 for each channel `
      + '(for a channel of several lines, the lines of each sample follow each other). first value is the first value of the first channel.',
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, { ...chain(i), data: [], first: 0 }, async () => {
      const data = await task(i).readDigital(positiveInt(i.samples ?? 1, 'samples per channel'), timeoutOf(i.timeout), ctx.signal);
      return { ...chain(i), data, first: data[0]?.[0] ?? 0 };
    }),
  };

  const writeDigital: NodeDef<{ autoStart: boolean }> = {
    ...base, kind: 'writeDigital', title: 'NI-DAQmx Write Digital Lines', glyph: 'DOw', aliases: aliases('write digital', 'digital write', 'set line', 'write lines'),
    inputs: [SESSION, { id: 'data', label: 'data (0/1)', type: ANY, optional: true, default: 0 },
      { id: 'timeout', label: 'timeout (s)', type: F64, optional: true, default: 10 }, ERR_IN],
    outputs: [SESSION, { id: 'written', label: 'samples written per channel', type: F64 }, ERR_OUT],
    config: z.object({ autoStart: z.boolean().default(true) }),
    doc: `${experimental}Writes 0 and 1 to the digital output channels of the task. data is one value (the same on every channel), a list of values `
      + '(split evenly over the channels, the first channel first), or one list per channel. Any value other than 0 is written as 1. autoStart starts the task by itself when it is not started yet.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, { ...chain(i), written: 0 }, async () => {
      const t = task(i);
      const { chans, lines } = await t.writeLinesPerChannel(ctx.signal);
      const { flat, per } = channelMajor(i.data, chans);
      if (per % lines) throw new DaqError(DAQ_ERR.input, `Each channel takes ${lines} lines per sample, but ${per} values were given for it.`);
      return { ...chain(i), written: await t.writeDigital(flat.map((v) => (v ? 1 : 0)), per / lines, config.autoStart, timeoutOf(i.timeout), ctx.signal) };
    }),
  };

  const readCounter: NodeDef = {
    ...base, kind: 'readCounter', title: 'NI-DAQmx Read Counter', glyph: 'CTr', aliases: aliases('read count', 'counter read', 'edge count'),
    inputs: [SESSION, { id: 'timeout', label: 'timeout (s)', type: F64, optional: true, default: 10 }, ERR_IN],
    outputs: [SESSION, { id: 'count', label: 'count', type: F64 }, ERR_OUT],
    doc: `${experimental}Reads the current count of a counter task made with Create Counter Edge Count. Start the task first.`,
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, { ...chain(i), count: 0 }, async () => ({ ...chain(i), count: await task(i).readCounter(timeoutOf(i.timeout), ctx.signal) })),
  };

  const clear: NodeDef = {
    ...base, kind: 'clear', title: 'NI-DAQmx Clear Task', glyph: 'TSx', aliases: aliases('close task', 'release task', 'daqmx clear'),
    // The error input is `errorIn`, not `errIn`: the scheduler skips nodes whose errIn carries an error, and a task must be
    // released even after a failure.
    inputs: [SESSION, { ...ERR_IN, id: 'errorIn' }], outputs: [ERR_OUT],
    doc: `${experimental}Stops the task and releases it. It runs even when error in is set, so a task is always cleared.`,
    evaluate: async (i) => {
      const incoming = i.errorIn as ErrorValue | undefined;
      const id = typeof i.session === 'string' ? i.session : '';
      try {
        if (id) {
          table.task(id);
          await table.clear(id);
        }
      } catch (e) {
        if (incoming?.status) return { errOut: incoming };
        return { errOut: e instanceof DaqError ? mkErr(e.code, e.source) : mkErr(DAQ_ERR.vendor, e instanceof Error ? e.message : String(e)) };
      }
      return { errOut: incoming?.status ? incoming : noErr() };
    },
  };

  return [devices, create, aiVoltage, aoVoltage, digitalLine, counter, clock, start, stop, waitDone, readAnalog, writeAnalog, readDigital, writeDigital, readCounter, clear];
}

export default definePack({ nodes: daqmxNodes() });

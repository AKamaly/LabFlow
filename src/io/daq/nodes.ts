// The nine DAQ nodes, shared by the LabJack and MCC packs. A pack supplies its vendor's open function, its config
// schemas and its channel examples; the kinds are namespaced by the pack (daq-labjack/aiRead, daq-mcc/aiRead).
import { z } from 'zod';
import type { ErrorValue, Waveform } from '../../shared/types/datatype';
import { ERR_IN, ERR_OUT, guarded } from '../../engine/nodes/errflow';
import { recordSession } from '../../engine/nodes/session-log';
import type { NodeContext, NodeDef, PortDef } from '../../engine/registry';
import { LibraryMissingError } from '../ffi';
import { daqSessions, type DaqSessions } from './sessions';
import { SimDaq } from './sim';
import { DAQ_ERR, DaqError, type DaqAiOptions, type DaqAoOptions, type DaqDevice, type DaqDeviceInfo } from './types';

export interface DaqPackSpec<OpenCfg extends Record<string, unknown>, AiCfg extends Record<string, unknown>, AoCfg extends Record<string, unknown>> {
  /** The pack id, which is also the session id prefix. */
  pack: string;
  vendor: DaqDeviceInfo['vendor'];
  openConfig: z.ZodType<OpenCfg>;
  aiConfig: z.ZodType<AiCfg>;
  aoConfig: z.ZodType<AoCfg>;
  /** Opens a real device. `device` is the trimmed device input ('' means the first one found). */
  open(device: string, config: OpenCfg, ctx: NodeContext): Promise<DaqDevice>;
  aiOptions(config: AiCfg): DaqAiOptions;
  aoOptions(config: AoCfg): DaqAoOptions;
  /** Example channel text, used as port defaults and in the docs. */
  examples: { ai: string; ao: string; di: string; do: string; device: string };
  /** One sentence for each node's doc about this vendor. */
  vendorDoc: string;
  sessions?: DaqSessions;
}

const SESSION: PortDef = { id: 'session', label: 'session', type: { k: 'session' } };
const F64 = { k: 'f64' } as const;
const LIST_F64 = { k: 'array', of: F64 } as const;
const ANY = { any: true } as const;

/** Channel text "AIN0, AIN1" or a list of names, as a clean list. */
export function channelList(v: unknown, what = 'channel'): string[] {
  let names: string[];
  if (typeof v === 'string') names = v.split(/[,;\s]+/);
  else if (Array.isArray(v) && v.every((x) => typeof x === 'string' || typeof x === 'number')) names = v.map(String);
  else throw new DaqError(DAQ_ERR.input, `Give ${what} names as text such as "AIN0, AIN1", or as a list of text.`);
  names = names.map((s) => s.trim()).filter(Boolean);
  if (!names.length) throw new DaqError(DAQ_ERR.input, `Name at least one ${what}.`);
  return names;
}

/** One number for every channel, or a list with one number per channel. */
export function valueList(v: unknown, count: number): number[] {
  const vals = typeof v === 'number' || typeof v === 'boolean' ? Array(count).fill(Number(v))
    : Array.isArray(v) ? v.map((x) => (typeof x === 'boolean' ? Number(x) : x)) : null;
  if (!vals || !vals.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    throw new DaqError(DAQ_ERR.input, 'Give the values as a number or a list of numbers.');
  }
  if (vals.length !== count) throw new DaqError(DAQ_ERR.input, `${count} channels need ${count} values, but ${vals.length} were given.`);
  return vals as number[];
}

const positive = (v: unknown, what: string, integer = false): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || (integer && !Number.isInteger(n))) throw new DaqError(DAQ_ERR.input, `${what} must be a ${integer ? 'whole ' : ''}number above 0.`);
  return n;
};

export function daqNodes<O extends Record<string, unknown>, A extends Record<string, unknown>, W extends Record<string, unknown>>(
  spec: DaqPackSpec<O, A, W>,
): NodeDef<any>[] {
  const table = spec.sessions ?? daqSessions;
  const V = spec.vendor;
  const aliases = (...more: string[]) => [...more, 'daq', V.toLowerCase(), 'data acquisition'];
  const chain = (i: Record<string, unknown>) => ({ session: typeof i.session === 'string' ? i.session : '' });
  const dev = (i: Record<string, unknown>) => table.entry(spec.pack, i.session).device;
  const base = { category: 'Instruments' as const, effects: 'instrument' as const };

  const open: NodeDef<O> = {
    ...base, kind: 'open', title: `${V} Open`, glyph: 'DAQ', aliases: aliases('open daq', 'connect daq', 'open device'),
    inputs: [{ id: 'device', label: 'device', type: { k: 'string' }, optional: true, default: '' }, ERR_IN],
    outputs: [SESSION, { id: 'model', label: 'model', type: { k: 'string' } }, { id: 'serial', label: 'serial', type: { k: 'string' } },
      { id: 'simulated', label: 'simulated', type: { k: 'bool' } }, ERR_OUT],
    config: spec.openConfig,
    doc: `Opens a ${V} device and gives a session for the other ${V} nodes. Leave device empty for the first device found, `
      + `give its ${spec.examples.device}, or type SIM for a simulated device that needs no hardware. ${spec.vendorDoc} `
      + 'Every device a run opens is closed when the run ends or is aborted.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.open, { session: '', model: '', serial: '', simulated: false }, async () => {
      const device = String(i.device ?? '').trim();
      let d: DaqDevice;
      if (device.toUpperCase() === 'SIM') d = new SimDaq(V, (ms, s) => ctx.clock.sleep(ms, s));
      else {
        try {
          d = await spec.open(device, config, ctx);
        } catch (e) {
          if (e instanceof LibraryMissingError) throw new DaqError(DAQ_ERR.notInstalled, e.message);
          throw e;
        }
      }
      const id = table.add(spec.pack, d, ctx);
      recordSession(ctx.runId, id, { resource: d.info.resource, idn: `${d.info.vendor},${d.info.model},${d.info.serial}`, simulated: d.info.simulated });
      return { session: id, model: d.info.model, serial: d.info.serial, simulated: d.info.simulated };
    }),
  };

  const aiRead: NodeDef<A> = {
    ...base, kind: 'aiRead', title: `${V} Analog Read`, glyph: 'AI', aliases: aliases('analog input', 'ai read', 'read voltage', 'ain'),
    inputs: [SESSION, { id: 'channels', label: 'channels', type: ANY, optional: true, default: spec.examples.ai }, ERR_IN],
    outputs: [SESSION, { id: 'values', label: 'values', type: LIST_F64 }, { id: 'value', label: 'first value', type: F64 }, ERR_OUT],
    config: spec.aiConfig,
    doc: `Reads analog inputs once, in volts, in the order named (for example ${spec.examples.ai}). values has one number per channel; `
      + 'first value is the first of them, for a single channel.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, { ...chain(i), values: [], value: 0 }, async () => {
      const values = await dev(i).aiRead(channelList(i.channels), spec.aiOptions(config), ctx.signal);
      return { ...chain(i), values, value: values[0] };
    }),
  };

  const aoWrite: NodeDef<W> = {
    ...base, kind: 'aoWrite', title: `${V} Analog Write`, glyph: 'AO', aliases: aliases('analog output', 'ao write', 'set voltage', 'dac'),
    inputs: [SESSION, { id: 'channels', label: 'channels', type: ANY, optional: true, default: spec.examples.ao },
      { id: 'values', label: 'volts', type: ANY, optional: true, default: 0 }, ERR_IN],
    outputs: [SESSION, ERR_OUT],
    config: spec.aoConfig,
    doc: `Sets analog outputs (for example ${spec.examples.ao}) to volts: one number for every channel, or a list with one number per channel.`,
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      const ch = channelList(i.channels);
      await dev(i).aoWrite(ch, valueList(i.values, ch.length), spec.aoOptions(config), ctx.signal);
      return chain(i);
    }),
  };

  const diRead: NodeDef = {
    ...base, kind: 'diRead', title: `${V} Digital Read`, glyph: 'DI', aliases: aliases('digital input', 'di read', 'read line', 'read port'),
    inputs: [SESSION, { id: 'lines', label: 'lines', type: ANY, optional: true, default: spec.examples.di }, ERR_IN],
    outputs: [SESSION, { id: 'values', label: 'values', type: LIST_F64 }, ERR_OUT],
    doc: `Reads digital inputs (for example ${spec.examples.di}), one number each.`,
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, { ...chain(i), values: [] }, async () => {
      const values = await dev(i).diRead(channelList(i.lines, 'line'), ctx.signal);
      return { ...chain(i), values };
    }),
  };

  const doWrite: NodeDef = {
    ...base, kind: 'doWrite', title: `${V} Digital Write`, glyph: 'DO', aliases: aliases('digital output', 'do write', 'set line', 'write port'),
    inputs: [SESSION, { id: 'lines', label: 'lines', type: ANY, optional: true, default: spec.examples.do },
      { id: 'values', label: 'values', type: ANY, optional: true, default: 0 }, ERR_IN],
    outputs: [SESSION, ERR_OUT],
    doc: `Sets digital outputs (for example ${spec.examples.do}): one value for every line, or a list with one value per line.`,
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.vendor, chain(i), async () => {
      const lines = channelList(i.lines, 'line');
      await dev(i).doWrite(lines, valueList(i.values, lines.length), ctx.signal);
      return chain(i);
    }),
  };

  const scanStart: NodeDef<A> = {
    ...base, kind: 'scanStart', title: `${V} Scan Start`, glyph: 'SC▶', aliases: aliases('stream start', 'start acquisition', 'hardware timed', 'buffered'),
    inputs: [SESSION, { id: 'channels', label: 'channels', type: ANY, optional: true, default: spec.examples.ai },
      { id: 'rate', label: 'rate (S/s)', type: F64, optional: true, default: 1000 },
      { id: 'buffer', label: 'scans per read', type: F64, optional: true, default: 100 }, ERR_IN],
    outputs: [SESSION, { id: 'rate', label: 'actual rate (S/s)', type: F64 }, ERR_OUT],
    config: spec.aiConfig,
    doc: 'Starts a hardware-timed scan of analog inputs at rate scans per second. Each Scan Read then returns scans per read '
      + 'samples of every channel. actual rate is the rate the device chose, which can differ a little from the one asked for.',
    evaluate: (i, ctx, config) => guarded(i, ctx.signal, DAQ_ERR.scan, { ...chain(i), rate: 0 }, async () => {
      const e = table.entry(spec.pack, i.session);
      const rate = positive(i.rate ?? 1000, 'rate');
      const perRead = positive(i.buffer ?? 100, 'scans per read', true);
      const r = await e.device.scanStart(channelList(i.channels), rate, perRead, spec.aiOptions(config), ctx.signal);
      e.scan = { t0: ctx.clock.now(), rate: r.rate, read: 0 };
      return { ...chain(i), rate: r.rate };
    }),
  };

  const scanRead: NodeDef = {
    ...base, kind: 'scanRead', title: `${V} Scan Read`, glyph: 'SC', aliases: aliases('stream read', 'read waveform', 'acquire'),
    inputs: [SESSION, ERR_IN],
    outputs: [SESSION, { id: 'waveforms', label: 'waveforms', type: { k: 'array', of: { k: 'waveform' } } },
      { id: 'backlog', label: 'backlog (scans)', type: F64 }, ERR_OUT],
    doc: 'Waits for the next block of a running scan and returns one waveform per channel, in channel order, with dt = 1 / actual rate. '
      + 'Call it in a loop often enough that backlog stays small.',
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.scan, { ...chain(i), waveforms: [], backlog: 0 }, async () => {
      const e = table.entry(spec.pack, i.session);
      const block = await e.device.scanRead(ctx.signal);
      const sc = e.scan ?? { t0: ctx.clock.now(), rate: 1, read: 0 };
      const t0 = sc.t0 + (sc.read / sc.rate) * 1000;
      sc.read += block.data[0]?.length ?? 0;
      const waveforms: Waveform[] = block.data.map((y) => ({ t0, dt: 1 / sc.rate, y }));
      return { ...chain(i), waveforms, backlog: block.backlog };
    }),
  };

  const scanStop: NodeDef = {
    ...base, kind: 'scanStop', title: `${V} Scan Stop`, glyph: 'SC■', aliases: aliases('stream stop', 'stop acquisition'),
    inputs: [SESSION, ERR_IN], outputs: [SESSION, ERR_OUT],
    doc: 'Stops a running scan. Stopping when no scan runs does nothing.',
    evaluate: (i, ctx) => guarded(i, ctx.signal, DAQ_ERR.scan, chain(i), async () => {
      const e = table.entry(spec.pack, i.session);
      e.scan = undefined;
      await e.device.scanStop();
      return chain(i);
    }),
  };

  const close: NodeDef = {
    ...base, kind: 'close', title: `${V} Close`, glyph: 'cls', aliases: aliases('close daq', 'disconnect'),
    inputs: [SESSION, ERR_IN], outputs: [ERR_OUT],
    doc: 'Stops any scan and closes the device. It runs even when error in is set, so a device is always released.',
    evaluate: async (i) => {
      const incoming = i.errIn as ErrorValue | undefined;
      const id = typeof i.session === 'string' ? i.session : '';
      try {
        if (id) {
          table.entry(spec.pack, id);
          await table.close(id);
        }
      } catch (e) {
        if (incoming?.status) return { errOut: incoming };
        const code = e instanceof DaqError ? e.code : DAQ_ERR.vendor;
        return { errOut: { status: true, code, source: e instanceof Error ? e.message : String(e) } };
      }
      return { errOut: incoming?.status ? incoming : { status: false, code: 0, source: '' } };
    },
  };

  return [open, aiRead, aoWrite, diRead, doWrite, scanStart, scanRead, scanStop, close];
}

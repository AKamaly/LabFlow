// Data log nodes (.lflog). One open log is one writer; reads go through the file.
import { dirname } from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';
import type { ChannelType, LogHeader } from '../../shared/datalog/format';
import { readLog } from '../../shared/datalog/reader';
import { createLogWriter, type LogWriter } from '../../shared/datalog/writer';
import type { Waveform } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { dropHandle, getHandle, putHandle, resolvePath } from './handles';

const S = { k: 'string' } as const;
const REF = { k: 'session' } as const;

const groupsSchema = z.array(z.object({
  name: z.string().min(1),
  channels: z.array(z.object({
    name: z.string().min(1),
    unit: z.string().default(''),
    type: z.enum(['f64', 'i32', 'text']).default('f64'),
    dt: z.number().positive().optional(),
  })),
}));

const open: NodeDef<{ program: string; groups: LogHeader['groups'] }> = {
  kind: 'log.open', title: 'Open Data Log', category: 'Files', aliases: ['open log', 'new data log', 'create log', 'lflog'], glyph: 'log',
  inputs: [{ id: 'path', label: 'path', type: { k: 'path' } }],
  outputs: [{ id: 'ref', label: 'log', type: REF }],
  config: z.object({
    program: z.string().default(''),
    groups: groupsSchema.default([{ name: 'data', channels: [{ name: 'value', unit: '', type: 'f64' }] }]),
  }), effects: 'io',
  doc: 'Creates a data log file (.lflog) and gets it ready for writing. The groups setting lists each group and its channels, with a unit, a type (f64, i32 or text) and, for sampled channels, the time step in seconds. An existing file at the path is replaced. Blocks are appended as you write, so a log that was cut off by a crash still reads back up to its last whole block.',
  evaluate: async (i, ctx, cfg) => {
    const path = resolvePath(ctx, i.path);
    await fs.promises.mkdir(dirname(path), { recursive: true });
    const w = createLogWriter(path, { program: cfg.program, groups: cfg.groups });
    return { ref: putHandle('log', ctx.runId, w, () => w.close()) };
  },
};

const write: NodeDef<{ group: string; channel: string }> = {
  kind: 'log.write', title: 'Write to Data Log', category: 'Files', aliases: ['log write', 'append log', 'log values', 'log waveform'], glyph: 'log+',
  inputs: [
    { id: 'ref', label: 'log', type: REF },
    { id: 'values', label: 'values', type: { any: true } },
  ],
  outputs: [{ id: 'ref', label: 'log', type: REF }],
  config: z.object({ group: z.string().default('data'), channel: z.string().default('value') }), effects: 'io',
  doc: 'Appends values to one channel of an open data log, chosen by the group and channel settings. Wire a single value, a list, or a waveform (its samples are written). Text channels take text or a list of text. Values are checked against the channel type before anything is written.',
  evaluate: (i, _c, cfg) => {
    const w = getHandle<LogWriter>('log', i.ref);
    const info = w.header.groups.find((g) => g.name === cfg.group)?.channels.find((c) => c.name === cfg.channel);
    if (!info) throw new Error(`The log has no channel "${cfg.channel}" in group "${cfg.group}".`);
    let v = i.values;
    if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray((v as Waveform).y)) v = (v as Waveform).y;
    const list = Array.isArray(v) ? v : [v];
    if (info.type === 'text') {
      if (list.some((x) => typeof x !== 'string')) throw new Error(`Channel "${cfg.channel}" holds text, but the values are not text.`);
    } else if (list.some((x) => typeof x !== 'number' && typeof x !== 'boolean')) {
      throw new Error(`Channel "${cfg.channel}" holds numbers (${info.type}), but the values are not numbers.`);
    }
    w.append(cfg.group, cfg.channel, list as number[] | string[]);
    return { ref: i.ref };
  },
};

const setProp: NodeDef = {
  kind: 'log.setProp', title: 'Set Log Property', category: 'Files', aliases: ['log property', 'log metadata', 'log note'], glyph: 'log:',
  inputs: [{ id: 'ref', label: 'log', type: REF }, { id: 'key', label: 'name', type: S }, { id: 'value', label: 'value', type: S }],
  outputs: [{ id: 'ref', label: 'log', type: REF }], effects: 'io',
  doc: 'Stores a named text property in the log, such as an operator name or a verdict. A property set later replaces one with the same name.',
  evaluate: (i) => {
    const key = String(i.key);
    if (!key) throw new Error('A log property needs a name.');
    getHandle<LogWriter>('log', i.ref).setProp(key, String(i.value));
    return { ref: i.ref };
  },
};

const close: NodeDef = {
  kind: 'log.close', title: 'Close Data Log', category: 'Files', aliases: ['close log'], glyph: 'log x',
  inputs: [{ id: 'ref', label: 'log', type: REF }], outputs: [], effects: 'io',
  doc: 'Closes an open data log. Everything written is already in the file.',
  evaluate: async (i) => {
    await dropHandle('log', i.ref);
    return {};
  },
};

const read: NodeDef<{ type: ChannelType }> = {
  kind: 'log.read', title: 'Read Data Log', category: 'Files', aliases: ['read log', 'load log', 'read lflog'], glyph: '>log',
  inputs: [
    { id: 'path', label: 'path', type: { k: 'path' } },
    { id: 'group', label: 'group', type: S },
    { id: 'channel', label: 'channel', type: S },
    { id: 'start', label: 'start', type: { k: 'f64' }, optional: true, default: 0 },
    { id: 'count', label: 'count', type: { k: 'f64' }, optional: true },
  ],
  outputs: (c): PortDef[] => [
    { id: 'values', label: 'values', type: { k: 'array', of: c.type === 'text' ? S : { k: 'f64' } } },
    { id: 'truncated', label: 'truncated', type: { k: 'bool' } },
  ],
  config: z.object({ type: z.enum(['f64', 'text']).default('f64') }), effects: 'io',
  doc: 'Reads values from one channel of a data log file, from a start index for a count (all of them by default). Set the type setting to match the channel: number channels read as f64 and text channels as text. Truncated is true when the file was cut off mid-write; every whole block is still returned.',
  evaluate: async (i, ctx, cfg) => {
    const path = resolvePath(ctx, i.path);
    let f;
    try { f = await readLog(path); } catch (e: any) {
      if (e?.code === 'ENOENT') throw new Error(`There is no file at ${path}.`);
      throw e;
    }
    const info = f.header.groups.find((g) => g.name === String(i.group))?.channels.find((c) => c.name === String(i.channel));
    if (!info) throw new Error(`The log has no channel "${String(i.channel)}" in group "${String(i.group)}".`);
    if ((info.type === 'text') !== (cfg.type === 'text')) {
      throw new Error(`Channel "${info.name}" holds ${info.type === 'text' ? 'text' : 'numbers'}; change the type setting to ${info.type === 'text' ? 'text' : 'f64'}.`);
    }
    const start = Number(i.start ?? 0);
    const count = i.count === undefined || i.count === null ? undefined : Number(i.count);
    const data = f.channel(String(i.group), String(i.channel), start, count);
    return { values: Array.isArray(data) ? data : Array.from(data), truncated: f.truncated };
  },
};

export function registerDatalog(reg: NodeRegistry): void {
  for (const d of [open, write, setProp, close, read]) reg.register(d);
}

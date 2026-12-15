// TDMS file nodes: open, write channels, set and get properties, read channels, list contents, close.
// The file format lives in ../tdms/format.ts. Every write appends one segment to the file at once, so the data is
// on disk even if the run stops; reads see what was written.
// Error codes: 6101 open failed, 6102 write failed, 6103 read failed, 6104 not a TDMS file or damaged, 6105 bad input.
import fs from 'node:fs';
import { basename, dirname, extname } from 'node:path';
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import type { DataType } from '../../shared/types/datatype';
import { AttrTable, isVariant, makeVariant } from '../../shared/types/variant';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import {
  CODE_OF, TDS, TdmsFormatError, TdmsModel, encodeSegment, isFloatCode, isIntegerCode, objectPath, typeName,
  type SegmentObject, type TdmsProperty, type TdmsTypeName,
} from '../tdms/format';
import { ERR_IN, ERR_OUT, NodeError, guarded, mkErr } from './errflow';
import { dropHandle, getHandle, putHandle, resolvePath } from './handles';

export const TDMS_ERR = { open: 6101, write: 6102, read: 6103, format: 6104, input: 6105 } as const;

const S = { k: 'string' } as const;
const F = { k: 'f64' } as const;
const REF = { k: 'session' } as const;
const REF_IN: PortDef = { id: 'ref', label: 'TDMS file', type: REF };
const REF_OUT: PortDef = { id: 'ref', label: 'TDMS file', type: REF };
const GROUP: PortDef = { id: 'group', label: 'group', type: S };
const CHANNEL: PortDef = { id: 'channel', label: 'channel', type: S };
const GROUP_OPT: PortDef = { ...GROUP, optional: true, default: '' };
const CHANNEL_OPT: PortDef = { ...CHANNEL, optional: true, default: '' };

interface TdmsHandle { path: string; model: TdmsModel; writable: boolean; queue: Promise<unknown> }

const handle = (ref: unknown): TdmsHandle => {
  try {
    return getHandle<TdmsHandle>('tdms', ref);
  } catch (e) {
    throw new NodeError(TDMS_ERR.input, (e as Error).message);
  }
};

/** Runs file work one call at a time per file, so two writes never interleave their segments. */
function serial<T>(h: TdmsHandle, fn: () => Promise<T>): Promise<T> {
  const next = h.queue.then(fn, fn);
  h.queue = next.catch(() => undefined);
  return next;
}

async function append(h: TdmsHandle, objects: SegmentObject[]): Promise<void> {
  if (!h.writable) throw new NodeError(TDMS_ERR.write, `${basename(h.path)} was opened read only.`);
  const seg = encodeSegment(objects);
  try {
    await fs.promises.appendFile(h.path, seg);
  } catch (e) {
    throw new NodeError(TDMS_ERR.write, `Could not write ${h.path}: ${(e as Error).message}`);
  }
  h.model.addSegments(seg);
}

/** The objects a write needs before its own: the file and the group, when the file does not have them yet. */
function parents(h: TdmsHandle, group: string): SegmentObject[] {
  const out: SegmentObject[] = [];
  if (!h.model.objects.has('/')) out.push({ path: '/' });
  if (group && !h.model.objects.has(objectPath(group))) out.push({ path: objectPath(group) });
  return out;
}

// ---- open ---------------------------------------------------------------------------------------------------------

type OpenMode = 'open' | 'openOrCreate' | 'create' | 'replace';

const open: NodeDef<{ mode: OpenMode; readOnly: boolean }> = {
  kind: 'tdms.open', title: 'TDMS Open', category: 'Files', aliases: ['open tdms', 'tdms file', 'technical data management', 'tdms create', 'tdms replace'], glyph: 'tdm',
  inputs: [{ id: 'path', label: 'path', type: { k: 'path' } }, ERR_IN],
  outputs: [REF_OUT, ERR_OUT],
  config: z.object({ mode: z.enum(['open', 'openOrCreate', 'create', 'replace']).default('open'), readOnly: z.boolean().default(false) }),
  effects: 'io',
  doc: 'Opens a TDMS file and gives a reference for the other TDMS nodes. The mode setting is open (the file must exist), openOrCreate, create (the file must not exist yet) or replace (a new empty file, replacing any old one). Read only refuses writes. A new file gets a root object named after the file. Relative paths start in the program\'s folder. Error 6101 when the file cannot be opened, 6104 when it is not a TDMS file.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, TDMS_ERR.open, { ref: '' }, async () => {
    const path = resolvePath(ctx, i.path);
    let bytes: Uint8Array | null = null;
    try {
      if (cfg.mode !== 'replace') bytes = new Uint8Array(await fs.promises.readFile(path));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new NodeError(TDMS_ERR.open, `Could not open ${path}: ${(e as Error).message}`);
    }
    if (cfg.mode === 'open' && !bytes) throw new NodeError(TDMS_ERR.open, `${path} does not exist. Set the mode to openOrCreate, create or replace to make a new file.`);
    if (cfg.mode === 'create' && bytes) throw new NodeError(TDMS_ERR.open, `${path} already exists. Set the mode to open or replace.`);
    if (cfg.readOnly && !bytes) throw new NodeError(TDMS_ERR.open, `${path} does not exist, so it cannot be opened read only.`);
    const model = new TdmsModel();
    if (bytes) {
      try {
        model.addSegments(bytes);
      } catch (e) {
        if (e instanceof TdmsFormatError) throw new NodeError(TDMS_ERR.format, `${basename(path)}: ${e.message}`);
        throw e;
      }
    }
    const h: TdmsHandle = { path, model, writable: !cfg.readOnly, queue: Promise.resolve() };
    if (!bytes) {
      try {
        await fs.promises.mkdir(dirname(path), { recursive: true });
        await fs.promises.writeFile(path, new Uint8Array(0));
      } catch (e) {
        throw new NodeError(TDMS_ERR.open, `Could not create ${path}: ${(e as Error).message}`);
      }
      const name = basename(path, extname(path));
      await append(h, [{ path: '/', properties: [['name', { code: TDS.string, value: name }]] }]);
    }
    return { ref: putHandle('tdms', ctx.runId, h) };
  }),
};

// ---- values in and out --------------------------------------------------------------------------------------------

const WRITE_TYPES = ['auto', 'f64', 'f32', 'i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64', 'string', 'bool', 'time'] as const;
type WriteType = (typeof WRITE_TYPES)[number];

const INT_RANGE: Partial<Record<TdmsTypeName, [number, number]>> = {
  i8: [-128, 127], i16: [-32768, 32767], i32: [-(2 ** 31), 2 ** 31 - 1], u8: [0, 255], u16: [0, 65535], u32: [0, 2 ** 32 - 1],
};
const BIG_RANGE: Partial<Record<TdmsTypeName, [bigint, bigint]>> = {
  i64: [-(2n ** 63n), 2n ** 63n - 1n], u64: [0n, 2n ** 64n - 1n],
};

/** The TDMS type a LabFlow scalar type maps to. */
function tdmsTypeOf(t: DataType | undefined): TdmsTypeName | null {
  switch (t?.k) {
    case 'f64': return 'f64';
    case 'i32': return 'i32';
    case 'u32': return 'u32';
    case 'u8': return 'u8';
    case 'i16': return 'i16';
    case 'u16': return 'u16';
    case 'i64': return 'i64';
    case 'bool': return 'bool';
    case 'string': case 'path': return 'string';
    case 'time': return 'time';
    case 'c128': return 'c128';
    case 'waveform': return 'f64';
    case 'array': return tdmsTypeOf(t.of);
    default: return null;
  }
}

function tdmsTypeOfValue(v: unknown): TdmsTypeName | null {
  if (typeof v === 'number') return 'f64';
  if (typeof v === 'bigint') return 'i64';
  if (typeof v === 'string') return 'string';
  if (typeof v === 'boolean') return 'bool';
  if (v && typeof v === 'object' && typeof (v as { re?: unknown }).re === 'number' && typeof (v as { im?: unknown }).im === 'number') return 'c128';
  return null;
}

/** Checks and converts values to the JS shape the writer needs for `type`. */
export function toTdmsValues(values: unknown[], type: TdmsTypeName, what: string): unknown[] {
  return values.map((v, n) => {
    const bad = (why: string): never => {
      throw new NodeError(TDMS_ERR.input, `${what}: value ${n} (${String(v)}) ${why}`);
    };
    switch (type) {
      case 'f64': case 'f32':
        if (typeof v === 'number') return v;
        if (typeof v === 'bigint') return Number(v);
        return bad('is not a number.');
      case 'i64': case 'u64': {
        let b: bigint;
        if (typeof v === 'bigint') b = v;
        else if (typeof v === 'number' && Number.isInteger(v)) b = BigInt(v);
        else return bad('is not a whole number.');
        const [lo, hi] = BIG_RANGE[type]!;
        return b >= lo && b <= hi ? b : bad(`does not fit in ${type}.`);
      }
      case 'i8': case 'i16': case 'i32': case 'u8': case 'u16': case 'u32': {
        const x = typeof v === 'bigint' ? Number(v) : v;
        if (typeof x !== 'number' || !Number.isInteger(x)) return bad('is not a whole number.');
        const [lo, hi] = INT_RANGE[type]!;
        return x >= lo && x <= hi ? x : bad(`does not fit in ${type}.`);
      }
      case 'string':
        if (v === null || v === undefined || typeof v === 'object') return bad('is not text.');
        return String(v);
      case 'bool':
        if (typeof v === 'boolean') return v;
        if (typeof v === 'number') return v !== 0;
        return bad('is not true or false.');
      case 'time':
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        return bad('is not a time.');
      case 'c64': case 'c128':
        if (typeof v === 'number') return { re: v, im: 0 };
        if (v && typeof v === 'object' && typeof (v as { re?: unknown }).re === 'number') return v;
        return bad('is not a complex number.');
    }
  });
}

const isWaveform = (v: unknown): v is { t0: number; dt: number; y: number[] } =>
  !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { dt?: unknown }).dt === 'number' && Array.isArray((v as { y?: unknown }).y);

// ---- write --------------------------------------------------------------------------------------------------------

type WriteCfg = { type: WriteType; wired?: DataType };

const write: NodeDef<WriteCfg> = {
  kind: 'tdms.write', title: 'TDMS Write', category: 'Files', aliases: ['write tdms', 'tdms write data', 'log tdms', 'tdms channel'], glyph: 'tdm>',
  inputs: [REF_IN, GROUP, CHANNEL, { id: 'data', label: 'data', type: { any: true } }, ERR_IN],
  outputs: [REF_OUT, ERR_OUT],
  config: z.object({ type: z.enum(WRITE_TYPES).default('auto'), wired: dataTypeSchema.optional() }), effects: 'io',
  doc: 'Appends values to a channel in a group, creating the group and channel when they are new. Data is one value, a list, or a waveform. A waveform writes its samples as numbers and sets the wf_start_time and wf_increment properties the first time, so TDMS Read can give the waveform back. The type setting picks the stored type: auto uses the channel\'s existing type, else the wired type (number f64, integer i32, long integer i64, text, true or false, time). Other choices are f32, i8, i16, u8, u16, u32 and u64; a value that does not fit is error 6105. Each write adds one segment to the file at once.',
  inferConfig: (config, inTypes) => {
    const t = inTypes['data'];
    if (!t) return { config };
    if (t.k === 'array' && t.of.k === 'array') return { error: 'data needs one value or one list, but the wire brings a list of lists. Write one channel per list.', input: 'data' };
    return { config: { ...config, wired: t } };
  },
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, TDMS_ERR.write, { ref: i.ref }, async () => {
    const h = handle(i.ref);
    const group = String(i.group ?? '');
    const channel = String(i.channel ?? '');
    if (!group || !channel) throw new NodeError(TDMS_ERR.input, 'TDMS Write needs a group name and a channel name.');
    const path = objectPath(group, channel);
    const what = `Channel "${channel}" in group "${group}"`;
    let values: unknown[];
    const props: [string, TdmsProperty][] = [];
    const existing = h.model.objects.get(path);
    if (isWaveform(i.data)) {
      values = i.data.y;
      if (!existing?.properties.has('wf_increment')) {
        props.push(['wf_start_time', { code: TDS.time, value: Number(i.data.t0 ?? 0) }], ['wf_increment', { code: TDS.f64, value: i.data.dt }],
          ['wf_start_offset', { code: TDS.f64, value: 0 }], ['wf_samples', { code: TDS.i32, value: values.length }]);
      }
    } else if (Array.isArray(i.data)) {
      if (i.data.some((x) => Array.isArray(x) || isWaveform(x))) throw new NodeError(TDMS_ERR.input, `${what}: data is a list of lists or waveforms. Write one channel per list.`);
      values = i.data;
    } else values = [i.data];
    let type: TdmsTypeName | null;
    if (cfg.type !== 'auto') type = cfg.type;
    else if (existing?.code !== undefined) {
      type = (typeName(existing.code) in CODE_OF ? typeName(existing.code) : null) as TdmsTypeName | null;
      if (!type) throw new NodeError(TDMS_ERR.write, `${what} holds ${typeName(existing.code)} values, which LabFlow cannot add to.`);
    } else type = tdmsTypeOf(cfg.wired) ?? (values.length ? tdmsTypeOfValue(values[0]) : 'f64');
    if (!type) throw new NodeError(TDMS_ERR.input, `${what}: LabFlow cannot write this kind of data to TDMS. Use numbers, text, true or false, times or a waveform.`);
    if (existing?.code !== undefined && existing.code !== CODE_OF[type] && !(type === 'f64' && existing.code === TDS.f64unit) && !(type === 'f32' && existing.code === TDS.f32unit)) {
      throw new NodeError(TDMS_ERR.write, `${what} holds ${typeName(existing.code)} values; it cannot take ${type} values. Set the type to ${typeName(existing.code)} or auto.`);
    }
    const converted = toTdmsValues(values, type, what);
    if (!converted.length && !props.length) return { ref: i.ref };
    const code = existing?.code ?? CODE_OF[type];
    await serial(h, () => append(h, [...parents(h, group), { path, data: { code, values: converted }, properties: props }]));
    return { ref: i.ref };
  }),
};

// ---- properties ---------------------------------------------------------------------------------------------------

/** A property's TDMS type and value from a LabFlow value and (when known) its type. */
function toProperty(name: string, v: unknown, t: DataType | undefined): TdmsProperty {
  const k = t?.k;
  if (k === 'enum' && t?.k === 'enum') return { code: TDS.string, value: t.items[Number(v)] ?? String(v) };
  const type = tdmsTypeOf(k === 'array' || k === 'waveform' || k === 'record' ? undefined : t) ?? tdmsTypeOfValue(v);
  if (type && type !== 'c128' && !Array.isArray(v)) return { code: CODE_OF[type], value: toTdmsValues([v], type, `Property "${name}"`)[0] };
  // Lists, records and anything else are stored as JSON text.
  return { code: TDS.string, value: JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? Number(x) : x)) };
}

type PropsCfg = { wired?: DataType };

const setProps: NodeDef<PropsCfg> = {
  kind: 'tdms.setProps', title: 'TDMS Set Properties', category: 'Files', aliases: ['tdms properties', 'tdms set property', 'tdms metadata', 'tdms attributes'], glyph: 'tdm@',
  inputs: [REF_IN, GROUP_OPT, CHANNEL_OPT, { id: 'properties', label: 'properties', type: { any: true } }, ERR_IN],
  outputs: [REF_OUT, ERR_OUT],
  config: z.object({ wired: dataTypeSchema.optional() }), effects: 'io',
  doc: 'Sets properties on the file (group and channel empty), on a group (channel empty) or on a channel, creating the group or channel when it is new. Wire a record: each field becomes a property with its type (number, integer, long integer, text, true or false, time). A menu value is stored as its item text, and lists or records inside the record are stored as JSON text. A variant holding a record works too. Setting a property that is already there replaces its value.',
  inferConfig: (config, inTypes) => {
    const t = inTypes['properties'];
    if (!t) return { config };
    if (t.k !== 'record' && t.k !== 'variant') return { error: 'properties needs a record, one field per property.', input: 'properties' };
    return { config: { ...config, wired: t } };
  },
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, TDMS_ERR.write, { ref: i.ref }, async () => {
    const h = handle(i.ref);
    const group = String(i.group ?? '');
    const channel = String(i.channel ?? '');
    if (channel && !group) throw new NodeError(TDMS_ERR.input, 'A channel needs a group name.');
    let rec = i.properties;
    let t = cfg.wired;
    if (isVariant(rec)) { t = rec.type; rec = rec.value; }
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) throw new NodeError(TDMS_ERR.input, 'TDMS Set Properties needs a record on properties, one field per property.');
    const fieldType = (name: string) => (t?.k === 'record' ? t.fields.find((f) => f.name === name)?.type : undefined);
    const props = Object.entries(rec as Record<string, unknown>).map(([name, v]) => [name, toProperty(name, v, fieldType(name))] as [string, TdmsProperty]);
    if (!props.length) return { ref: i.ref };
    const path = objectPath(group, channel);
    await serial(h, () => append(h, [...parents(h, group).filter((p) => p.path !== path), { path, properties: props }]));
    return { ref: i.ref };
  }),
};

/** A property as a LabFlow value and type. */
function fromProperty(p: TdmsProperty): { value: unknown; type: DataType } {
  if (p.code === TDS.time) return { value: p.value, type: { k: 'time' } };
  if (p.code === TDS.i64 || p.code === TDS.u64) return { value: p.value, type: { k: 'i64' } };
  if (isIntegerCode(p.code) || isFloatCode(p.code)) return { value: Number(p.value), type: { k: 'f64' } };
  if (p.code === TDS.bool) return { value: p.value, type: { k: 'bool' } };
  if (p.code === TDS.c64 || p.code === TDS.c128) return { value: p.value, type: { k: 'c128' } };
  return { value: String(p.value), type: S };
}

const propText = (p: TdmsProperty): string => {
  if (p.code === TDS.time) return new Date(Number(p.value)).toISOString();
  if (p.code === TDS.c64 || p.code === TDS.c128) { const c = p.value as { re: number; im: number }; return `${c.re}${c.im < 0 ? '-' : '+'}${Math.abs(c.im)}i`; }
  return String(p.value);
};

function findObject(h: TdmsHandle, group: string, channel: string) {
  if (channel && !group) throw new NodeError(TDMS_ERR.input, 'A channel needs a group name.');
  const path = objectPath(group, channel);
  const o = h.model.objects.get(path);
  if (!o) {
    const where = channel ? `channel "${channel}" in group "${group}"` : group ? `group "${group}"` : 'root object';
    throw new NodeError(TDMS_ERR.read, `${basename(h.path)} has no ${where}.${listHint(h, group)}`);
  }
  return o;
}

function listHint(h: TdmsHandle, group: string): string {
  const groups = groupsOf(h.model);
  if (!groups.length) return ' The file has no groups yet.';
  if (group && groups.includes(group)) {
    const chans = channelsOf(h.model).filter((c) => c.group === group).map((c) => `"${c.channel}"`);
    return chans.length ? ` Its channels are ${chans.join(', ')}.` : ' The group has no channels.';
  }
  return ` Its groups are ${groups.map((g) => `"${g}"`).join(', ')}.`;
}

const getProps: NodeDef = {
  kind: 'tdms.getProps', title: 'TDMS Get Properties', category: 'Files', aliases: ['tdms read properties', 'tdms get property', 'tdms metadata read'], glyph: 'tdm?',
  inputs: [REF_IN, GROUP_OPT, CHANNEL_OPT, ERR_IN],
  outputs: [REF_OUT, { id: 'names', label: 'names', type: { k: 'array', of: S } }, { id: 'values', label: 'values as text', type: { k: 'array', of: S } },
    { id: 'properties', label: 'properties', type: { k: 'variant' } }, ERR_OUT],
  effects: 'io',
  doc: 'Gives the properties of the file (group and channel empty), a group or a channel: their names in file order, their values as text, and a variant holding them as a record. Each property is also an attribute of that variant, so Get Variant Attribute looks one up by name. Times come out as times, whole numbers of up to 32 bits and decimals as numbers, 64-bit integers as long integers. Error 6103 when the group or channel is not in the file.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, TDMS_ERR.read, { ref: i.ref, names: [], values: [], properties: makeVariant({ k: 'record', fields: [] }, {}) }, () => {
    const h = handle(i.ref);
    const o = findObject(h, String(i.group ?? ''), String(i.channel ?? ''));
    const entries = [...o.properties.entries()];
    const rec: Record<string, unknown> = {};
    const fields: { name: string; type: DataType }[] = [];
    for (const [name, p] of entries) {
      const { value, type } = fromProperty(p);
      rec[name] = value;
      fields.push({ name, type });
    }
    return {
      ref: i.ref,
      names: entries.map(([n]) => n),
      values: entries.map(([, p]) => propText(p)),
      properties: makeVariant({ k: 'record', fields }, rec, AttrTable.from(rec)),
    };
  }),
};

// ---- read ---------------------------------------------------------------------------------------------------------

const READ_TYPES = ['f64', 'i64', 'string', 'bool', 'time', 'waveform', 'c128'] as const;
type ReadType = (typeof READ_TYPES)[number];
const readOutType = (t: ReadType): DataType => (t === 'waveform' ? { k: 'waveform' } : { k: 'array', of: { k: t } as DataType });

function convertRead(values: unknown[], code: number, want: ReadType, what: string): unknown[] {
  const refuse = (): never => {
    throw new NodeError(TDMS_ERR.read, `${what} holds ${typeName(code)} values, which cannot be read as ${want === 'f64' || want === 'waveform' ? 'numbers' : want}. Change the type setting.`);
  };
  const numeric = isIntegerCode(code) || isFloatCode(code);
  switch (want) {
    case 'f64': case 'waveform':
      if (numeric || code === TDS.time) return values.map(Number);
      if (code === TDS.bool) return values.map((v) => (v ? 1 : 0));
      return refuse();
    case 'i64':
      if (isIntegerCode(code)) return values.map((v) => BigInt(v as number | bigint));
      return refuse();
    case 'string':
      if (code === TDS.string) return values;
      if (numeric || code === TDS.bool) return values.map(String);
      if (code === TDS.time) return values.map((v) => new Date(Number(v)).toISOString());
      return refuse();
    case 'bool':
      if (code === TDS.bool) return values;
      if (numeric) return values.map((v) => Number(v) !== 0);
      return refuse();
    case 'time':
      if (code === TDS.time) return values;
      return refuse();
    case 'c128':
      if (code === TDS.c64 || code === TDS.c128) return values;
      if (numeric) return values.map((v) => ({ re: Number(v), im: 0 }));
      return refuse();
  }
}

const read: NodeDef<{ type: ReadType }> = {
  kind: 'tdms.read', title: 'TDMS Read', category: 'Files', aliases: ['read tdms', 'tdms read data', 'load tdms', 'tdms channel data'], glyph: '>tdm',
  inputs: [REF_IN, GROUP, CHANNEL, { id: 'offset', label: 'offset', type: F, optional: true, default: 0 },
    { id: 'count', label: 'count', type: F, optional: true, default: -1 }, ERR_IN],
  outputs: (c) => [REF_OUT, { id: 'data', label: 'data', type: readOutType(c.type) }, { id: 'total', label: 'total values', type: F }, ERR_OUT],
  config: z.object({ type: z.enum(READ_TYPES).default('f64') }), effects: 'io',
  doc: 'Reads values from a channel, starting at offset and taking count values (all of them when count is negative). The type setting picks the output: numbers (any number channel, and true or false as 1 and 0), long integers, text (numbers are turned into text), true or false, times, complex numbers, or a waveform built from the channel\'s wf_start_time and wf_increment properties. Total values is the channel\'s full length. Error 6103 names the groups or channels the file has when the one asked for is missing.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, TDMS_ERR.read,
    { ref: i.ref, data: cfg.type === 'waveform' ? { t0: 0, dt: 1, y: [] } : [], total: 0 }, () => {
      const h = handle(i.ref);
      const group = String(i.group ?? '');
      const channel = String(i.channel ?? '');
      if (!group || !channel) throw new NodeError(TDMS_ERR.input, 'TDMS Read needs a group name and a channel name.');
      const o = findObject(h, group, channel);
      const offset = Math.max(0, Math.floor(Number(i.offset ?? 0)) || 0);
      const count = Number(i.count ?? -1);
      const raw = o.code === undefined ? [] : h.model.read(o.path, offset, Number.isFinite(count) ? count : -1);
      const what = `Channel "${channel}" in group "${group}"`;
      const values = o.code === undefined ? [] : convertRead(raw, o.code, cfg.type, what);
      if (cfg.type !== 'waveform') return { ref: i.ref, data: values, total: o.length };
      const dt = Number(o.properties.get('wf_increment')?.value ?? 1);
      const start = o.properties.get('wf_start_time');
      const t0 = (start ? Number(start.value) : 0) + offset * dt * 1000;
      return { ref: i.ref, data: { t0, dt, y: values }, total: o.length };
    }),
};

// ---- list and close -----------------------------------------------------------------------------------------------

function groupsOf(m: TdmsModel): string[] {
  const out: string[] = [];
  for (const o of m.objects.values()) if (o.group !== null && !out.includes(o.group)) out.push(o.group);
  return out;
}

function channelsOf(m: TdmsModel): { group: string; channel: string; type: string; length: number }[] {
  return [...m.objects.values()].filter((o) => o.channel !== null)
    .map((o) => ({ group: o.group!, channel: o.channel!, type: o.code === undefined ? 'none' : typeName(o.code), length: o.length }));
}

const CHANNEL_INFO: DataType = { k: 'record', fields: [{ name: 'group', type: S }, { name: 'channel', type: S }, { name: 'type', type: S }, { name: 'length', type: F }] };

const list: NodeDef = {
  kind: 'tdms.list', title: 'TDMS List Contents', category: 'Files', aliases: ['tdms contents', 'tdms groups', 'tdms channels', 'list tdms'], glyph: 'tdm*',
  inputs: [REF_IN, GROUP_OPT, ERR_IN],
  outputs: [REF_OUT, { id: 'groups', label: 'groups', type: { k: 'array', of: S } },
    { id: 'channels', label: 'channels', type: { k: 'array', of: CHANNEL_INFO } }, ERR_OUT],
  effects: 'io',
  doc: 'Lists the groups in the file and its channels, in file order. Each channel comes as a record with its group, its name, its stored type (such as f64 or string) and how many values it holds. With a group name, only that group\'s channels are listed.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, TDMS_ERR.read, { ref: i.ref, groups: [], channels: [] }, () => {
    const h = handle(i.ref);
    const group = String(i.group ?? '');
    const channels = channelsOf(h.model).filter((c) => !group || c.group === group);
    return { ref: i.ref, groups: groupsOf(h.model), channels };
  }),
};

const close: NodeDef = {
  kind: 'tdms.close', title: 'TDMS Close', category: 'Files', aliases: ['close tdms', 'tdms close file'], glyph: 'tdm x',
  // `errorIn`, not `errIn`: the file is closed even when an error came in.
  inputs: [REF_IN, { ...ERR_IN, id: 'errorIn' }],
  outputs: [ERR_OUT], effects: 'io',
  doc: 'Closes the TDMS file. Every write is already on disk, so closing only releases the file. It closes even when an error came in, and passes that error on. A file left open is closed when the run ends.',
  evaluate: async (i) => {
    const incoming = i.errorIn as { status: boolean; code: number; source: string } | undefined;
    try {
      const h = typeof i.ref === 'string' ? (() => { try { return getHandle<TdmsHandle>('tdms', i.ref); } catch { return null; } })() : null;
      if (h) await h.queue;
      await dropHandle('tdms', i.ref);
    } catch (e) {
      if (!incoming?.status) return { errOut: mkErr(TDMS_ERR.write, (e as Error).message) };
    }
    return { errOut: incoming?.status ? incoming : { status: false, code: 0, source: '' } };
  },
};

export function registerTdms(reg: NodeRegistry): void {
  for (const d of [open, write, setProps, getProps, read, list, close]) reg.register(d);
}

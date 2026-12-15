// Waveform nodes: build a waveform from its parts, take it apart, and keep named attributes on it (channel
// name, units, the instrument it came from). Attributes ride along in the waveform's optional `attrs` map;
// each value is stored as a variant so it comes back out with its type.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import { defaultValue, type DataType, type Waveform } from '../../shared/types/datatype';
import { inferType, isVariant, makeVariant, valueMatches } from '../../shared/types/variant';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { noErr } from './errflow';
import { convert, VARIANT_MISMATCH } from './variants';

const W = { k: 'waveform' } as const;
const F = { k: 'f64' } as const;
const V = { k: 'variant' } as const;
const FL = { k: 'array', of: F } as const;
const waveIn: PortDef = { id: 'waveform', label: 'waveform', type: W };
const waveOut: PortDef = { id: 'waveform', label: 'waveform', type: W };
const nameIn: PortDef = { id: 'name', label: 'name', type: { k: 'string' } };
const errOut: PortDef = { id: 'errOut', label: 'error out', type: { k: 'error' } };

function needWave(v: unknown, who: string): Waveform {
  const w = v as Waveform | undefined;
  if (!w || typeof w !== 'object' || !Array.isArray(w.y)) throw new Error(`${who} needs a waveform.`);
  return w;
}

/** The waveform's attributes, or an empty map. Never the waveform's own object (callers copy before writing). */
const attrsOf = (w: Waveform): Record<string, unknown> => (w.attrs && typeof w.attrs === 'object' ? w.attrs : {});

/** A copy of `w` with `attrs`, dropping the map when it is empty so plain waveforms stay three fields. */
function withAttrs(w: Waveform, attrs: Record<string, unknown>): Waveform {
  const out: Waveform = { t0: w.t0, dt: w.dt, y: w.y };
  if (Object.keys(attrs).length) out.attrs = attrs;
  return out;
}

const build: NodeDef = {
  kind: 'wfm.build', title: 'Build Waveform', category: 'Signals', aliases: ['build waveform', 'make waveform', 'waveform from array', 'set t0', 'set dt'], glyph: 'W+',
  inputs: [
    { id: 'waveform', label: 'waveform', type: W, optional: true },
    { id: 't0', label: 't0', type: { k: 'time' }, optional: true },
    { id: 'dt', label: 'dt (s)', type: F, optional: true },
    { id: 'y', label: 'Y', type: FL, optional: true },
  ],
  outputs: [waveOut], effects: 'pure',
  doc: 'Builds a waveform from a start time t0, a sample interval dt in seconds and the samples Y. With a waveform wired, only the parts you wire are replaced and its attributes are kept; without one, t0 defaults to 0, dt to 1 and Y to an empty list. dt must be above 0.',
  evaluate: (i) => {
    const base: Waveform = i.waveform !== undefined ? needWave(i.waveform, 'Build Waveform') : { t0: 0, dt: 1, y: [] };
    const dt = i.dt !== undefined ? Number(i.dt) : base.dt;
    if (!(dt > 0) || !Number.isFinite(dt)) throw new Error(`Build Waveform: dt must be a positive number of seconds, got ${dt}.`);
    const y = i.y !== undefined ? (i.y as unknown[]).map(Number) : base.y;
    return { waveform: withAttrs({ t0: i.t0 !== undefined ? Number(i.t0) : base.t0, dt, y }, { ...attrsOf(base) }) };
  },
};

const components: NodeDef = {
  kind: 'wfm.components', title: 'Get Waveform Components', category: 'Signals', aliases: ['get waveform components', 'waveform parts', 'unbundle waveform', 'get t0', 'get dt', 'get y'], glyph: 'W-',
  inputs: [waveIn],
  outputs: [{ id: 't0', label: 't0', type: { k: 'time' } }, { id: 'dt', label: 'dt (s)', type: F }, { id: 'y', label: 'Y', type: FL },
    { id: 'names', label: 'attribute names', type: { k: 'array', of: { k: 'string' } } }],
  effects: 'pure',
  doc: 'Takes a waveform apart into its start time t0, its sample interval dt in seconds, its samples Y, and the names of its attributes (sorted).',
  evaluate: (i) => {
    const w = needWave(i.waveform, 'Get Waveform Components');
    return { t0: w.t0, dt: w.dt, y: w.y, names: Object.keys(attrsOf(w)).sort() };
  },
};

const setAttr: NodeDef = {
  kind: 'wfm.setAttr', title: 'Set Waveform Attribute', category: 'Signals', aliases: ['set waveform attribute', 'waveform attribute', 'channel name', 'unit', 'tag waveform'], glyph: 'W@+',
  inputs: [waveIn, nameIn, { id: 'value', label: 'value', type: V }],
  outputs: [waveOut, { id: 'replaced', label: 'replaced', type: { k: 'bool' } }], effects: 'pure',
  doc: 'Gives a copy of the waveform with the named attribute set to the value, which can be any type (it is kept with its type). Replaced is true when the name already had a value. Typical attributes are a channel name, a unit or the instrument a record came from.',
  evaluate: (i) => {
    const w = needWave(i.waveform, 'Set Waveform Attribute');
    const name = String(i.name ?? '');
    if (!name) throw new Error('Set Waveform Attribute needs a name.');
    const attrs = { ...attrsOf(w) };
    const replaced = Object.prototype.hasOwnProperty.call(attrs, name);
    // defineProperty, so a name like __proto__ is an ordinary key and never the object's prototype.
    Object.defineProperty(attrs, name, { value: isVariant(i.value) ? i.value : makeVariant(inferType(i.value), i.value),
      enumerable: true, writable: true, configurable: true });
    return { waveform: withAttrs(w, attrs), replaced };
  },
};

type TypedCfg = { type: DataType };
const getAttr: NodeDef<TypedCfg> = {
  kind: 'wfm.getAttr', title: 'Get Waveform Attribute', category: 'Signals', aliases: ['get waveform attribute', 'read waveform attribute', 'channel name', 'unit'], glyph: 'W@?',
  inputs: (c) => [waveIn, nameIn, { id: 'default', label: 'default', type: c.type, optional: true }],
  outputs: (c) => [{ id: 'value', label: 'value', type: c.type }, { id: 'found', label: 'found', type: { k: 'bool' } }, errOut],
  config: z.object({ type: dataTypeSchema.default({ k: 'string' }) }), effects: 'pure',
  doc: `Looks up a named waveform attribute and gives it as the type in the type setting (text by default; choose variant to get any type). Found is false when the name is not set, and the value is then the default input or the type's default. When the attribute holds some other type, the value is the default and error out carries code ${VARIANT_MISMATCH}.`,
  evaluate: (i, _c, cfg) => {
    const w = needWave(i.waveform, 'Get Waveform Attribute');
    const name = String(i.name ?? '');
    const fallback = i.default !== undefined ? i.default : defaultValue(cfg.type);
    const attrs = attrsOf(w);
    if (!Object.prototype.hasOwnProperty.call(attrs, name)) return { value: fallback, found: false, errOut: noErr() };
    const stored = attrs[name];
    let out: { value: unknown } | null;
    if (isVariant(stored)) out = convert(stored, V, cfg.type);
    else if (cfg.type.k === 'variant') out = { value: makeVariant(inferType(stored), stored) };
    else out = valueMatches(stored, cfg.type) ? { value: stored } : null;
    if (!out) {
      return { value: fallback, found: true,
        errOut: { status: true, code: VARIANT_MISMATCH, source: `Get Waveform Attribute "${name}": the attribute does not hold the type in the type setting` } };
    }
    return { value: out.value, found: true, errOut: noErr() };
  },
};

export function registerWaveform(reg: NodeRegistry): void {
  for (const d of [build, components, setAttr, getAttr] as NodeDef<any>[]) reg.register(d);
}

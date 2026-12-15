// Variant nodes: wrap any value with its type, get it back out with a type check, and keep named
// attributes on the variant as a fast lookup table.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import { coerce, defaultValue, isAssignable, typeLabel, type DataType, type ErrorValue, type Variant } from '../../shared/types/datatype';
import { attrTable, inferType, isVariant, makeVariant, valueMatches } from '../../shared/types/variant';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { noErr } from './errflow';

/** Error code for a variant (or attribute) that does not hold the requested type. */
export const VARIANT_MISMATCH = 5701;

const V = { k: 'variant' } as const;
const E = { k: 'error' } as const;
const variantIn: PortDef = { id: 'variant', label: 'variant', type: V };
const variantOut: PortDef = { id: 'variant', label: 'variant', type: V };
const nameIn: PortDef = { id: 'name', label: 'name', type: { k: 'string' } };
const errIn: PortDef = { id: 'errIn', label: 'error in', type: E, optional: true, default: noErr() };
const errOut: PortDef = { id: 'errOut', label: 'error out', type: E };
const typedCfg = z.object({ type: dataTypeSchema.default({ k: 'f64' }) });
type TypedCfg = { type: DataType };

function needVariant(v: unknown): Variant {
  if (!isVariant(v)) throw new Error('This input needs a variant.');
  return v;
}

const mismatch = (title: string, held: DataType, want: DataType): ErrorValue => ({
  status: true, code: VARIANT_MISMATCH, source: `${title}: the variant holds ${typeLabel(held)}, not ${typeLabel(want)}`,
});

/** Converts a value of type `held` to `want`, or null when it cannot. A variant unwraps or passes through. */
export function convert(value: unknown, held: DataType, want: DataType): { value: unknown } | null {
  if (want.k === 'variant') return { value: held.k === 'variant' ? value : makeVariant(held, value) };
  if (held.k === 'variant') {
    if (!isVariant(value)) return null;
    return convert(value.value, value.type, want);
  }
  if (isAssignable(held, want) === false) return null;
  return { value: coerce(value, held, want) };
}

const toVariant: NodeDef<{ type?: DataType }> = {
  kind: 'var.to', title: 'To Variant', category: 'Records', aliases: ['variant', 'to variant', 'wrap', 'any value', 'box'], glyph: 'V+',
  inputs: [{ id: 'value', label: 'value', type: { any: true } }],
  outputs: [variantOut],
  config: z.object({ type: dataTypeSchema.optional() }), effects: 'pure',
  doc: 'Wraps any value in a variant, which carries the value together with its type and a set of named attributes. The editor records the wired type in the type setting; without it the type is read from the value, and numbers count as plain numbers. A variant in gives the same variant out.',
  evaluate: (i, _c, cfg) => {
    const type = cfg.type ?? inferType(i.value);
    if (type.k === 'variant' && isVariant(i.value)) return { variant: i.value };
    return { variant: makeVariant(type, i.value) };
  },
};

const fromVariant: NodeDef<TypedCfg> = {
  kind: 'var.from', title: 'From Variant', category: 'Records', aliases: ['from variant', 'variant to data', 'unwrap', 'unbox'], glyph: 'V-',
  inputs: [variantIn, errIn],
  outputs: (c) => [{ id: 'value', label: 'value', type: c.type }, errOut],
  config: typedCfg, effects: 'pure',
  doc: `Takes the value back out of a variant as the type in the type setting. Whole numbers widen to numbers, and lists and records convert field by field. When the variant holds some other type, the value is the type's default and error out carries code ${VARIANT_MISMATCH}. An error on error in passes straight through.`,
  evaluate: (i, _c, cfg) => {
    const e = i.errIn as ErrorValue | undefined;
    if (e?.status) return { value: defaultValue(cfg.type), errOut: e };
    if (!isVariant(i.variant)) return { value: defaultValue(cfg.type), errOut: mismatch('From Variant', inferType(i.variant), cfg.type) };
    const v = i.variant;
    const out = convert(v, V, cfg.type);
    if (!out) return { value: defaultValue(cfg.type), errOut: mismatch('From Variant', v.type, cfg.type) };
    return { value: out.value, errOut: noErr() };
  },
};

const setAttr: NodeDef = {
  kind: 'var.setAttr', title: 'Set Variant Attribute', category: 'Records', aliases: ['set attribute', 'variant attribute', 'lookup table set', 'dictionary set', 'map set'], glyph: 'V@+',
  inputs: [variantIn, nameIn, { id: 'value', label: 'value', type: { any: true } }],
  outputs: [variantOut, { id: 'replaced', label: 'replaced', type: { k: 'bool' } }],
  effects: 'pure',
  doc: 'Gives a copy of the variant with the named attribute set to the value. Replaced is true when the name already had a value. The variant on the input is not changed, and setting one attribute takes the same short time with ten keys or ten thousand, so attributes make a good lookup table.',
  evaluate: (i) => {
    const v = needVariant(i.variant);
    const name = String(i.name ?? '');
    if (!name) throw new Error('Set Variant Attribute needs a name.');
    const table = attrTable(v);
    const replaced = table.has(name);   // ask before set: reading the old table after would move the shared map back
    return { variant: makeVariant(v.type, v.value, table.set(name, i.value)), replaced };
  },
};

const getAttr: NodeDef<TypedCfg> = {
  kind: 'var.getAttr', title: 'Get Variant Attribute', category: 'Records', aliases: ['get attribute', 'lookup', 'lookup table get', 'dictionary get', 'map get'], glyph: 'V@?',
  inputs: (c) => [variantIn, nameIn, { id: 'default', label: 'default', type: c.type, optional: true }],
  outputs: (c) => [{ id: 'value', label: 'value', type: c.type }, { id: 'found', label: 'found', type: { k: 'bool' } }, errOut],
  config: typedCfg, effects: 'pure',
  doc: `Looks up a named attribute and gives it as the type in the type setting. Found is false when the name is not set, and the value is then the default input (or the type's default). When the stored value is some other type, the value is the default and error out carries code ${VARIANT_MISMATCH}.`,
  evaluate: (i, _c, cfg) => {
    const v = needVariant(i.variant);
    const fallback = i.default !== undefined ? i.default : defaultValue(cfg.type);
    const table = attrTable(v);
    const name = String(i.name ?? '');
    if (!table.has(name)) return { value: fallback, found: false, errOut: noErr() };
    const stored = table.get(name);
    let out: { value: unknown } | null;
    if (isVariant(stored)) out = convert(stored, V, cfg.type);
    else if (cfg.type.k === 'variant') out = { value: makeVariant(inferType(stored), stored) };
    else out = valueMatches(stored, cfg.type) ? { value: stored } : null;
    if (!out) return { value: fallback, found: true, errOut: mismatch(`Get Variant Attribute "${name}"`, inferType(stored), cfg.type) };
    return { value: out.value, found: true, errOut: noErr() };
  },
};

const deleteAttr: NodeDef = {
  kind: 'var.deleteAttr', title: 'Delete Variant Attribute', category: 'Records', aliases: ['delete attribute', 'remove attribute', 'dictionary delete'], glyph: 'V@x',
  inputs: [variantIn, { id: 'name', label: 'name', type: { k: 'string' }, optional: true, default: '' }],
  outputs: [variantOut, { id: 'found', label: 'found', type: { k: 'bool' } }],
  effects: 'pure',
  doc: 'Gives a copy of the variant without the named attribute. Found tells whether the name was set. With an empty name every attribute is removed, and found tells whether there were any.',
  evaluate: (i) => {
    const v = needVariant(i.variant);
    const table = attrTable(v);
    const name = String(i.name ?? '');
    if (!name) return { variant: makeVariant(v.type, v.value), found: table.size > 0 };
    const found = table.has(name);
    return { variant: makeVariant(v.type, v.value, table.delete(name)), found };
  },
};

const attrNames: NodeDef = {
  kind: 'var.attrNames', title: 'Variant Attribute Names', category: 'Records', aliases: ['attribute names', 'list attributes', 'dictionary keys', 'keys'], glyph: 'V@*',
  inputs: [variantIn],
  outputs: [{ id: 'names', label: 'names', type: { k: 'array', of: { k: 'string' } } }],
  effects: 'pure',
  doc: 'Lists the names of every attribute on the variant, sorted by character code.',
  evaluate: (i) => ({ names: attrTable(needVariant(i.variant)).keys() }),
};

const typeOf: NodeDef = {
  kind: 'var.typeOf', title: 'Variant Type', category: 'Records', aliases: ['type of', 'variant type', 'what type'], glyph: 'V?',
  inputs: [variantIn],
  outputs: [{ id: 'label', label: 'type name', type: { k: 'string' } }, { id: 'kind', label: 'kind', type: { k: 'string' } }],
  effects: 'pure',
  doc: 'Tells what type of value the variant holds: a readable name such as "list of number", and the short kind id such as array, f64 or record.',
  evaluate: (i) => {
    const v = needVariant(i.variant);
    return { label: typeLabel(v.type), kind: v.type.k };
  },
};

export function registerVariants(reg: NodeRegistry): void {
  for (const d of [toVariant, fromVariant, setAttr, getAttr, deleteAttr, attrNames, typeOf]) reg.register(d);
}

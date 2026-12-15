// Class nodes: make an object, read and write its fields, call its methods, cast it to another class.
// These kinds compile themselves (compileNode, see engine/classes): their real ports come from the .lfclass
// files. The ports declared here are what palettes and the node reference show before a class is chosen.
import { z } from 'zod';
import type { ErrorValue, ObjectValue } from '../../shared/types/datatype';
import { buildCall, buildCast, buildGet, buildNew, buildSet } from '../classes/builders';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry } from '../registry';

/** Code set on the cast's error output when the object is not of the requested class. */
export const CAST_ERROR_CODE = 5401;

const ERR: DataType = { k: 'error' };
const anyObject = (cls?: unknown): DataType => ({ k: 'object', class: typeof cls === 'string' ? cls : '' });

function asObject(v: unknown, title: string): ObjectValue {
  if (!v || typeof v !== 'object' || typeof (v as ObjectValue).class !== 'string' || !(v as ObjectValue).fields) {
    throw new Error(`${title} needs an object on its input.`);
  }
  return v as ObjectValue;
}

const classOnly = z.object({ class: z.string().default('') }).passthrough();
const fieldOnly = z.object({ field: z.string().default('') }).passthrough();

const objNew: NodeDef<{ class: string; defaults?: Record<string, unknown> }> = {
  kind: 'obj.new', title: 'New Object', category: 'Records', aliases: ['new object', 'create object', 'instance', 'class constant', 'construct'], glyph: 'new',
  inputs: [],
  outputs: (c) => [{ id: 'object', label: 'object', type: anyObject(c.class) }],
  config: classOnly as z.ZodType<{ class: string; defaults?: Record<string, unknown> }>, effects: 'pure', compileNode: buildNew,
  doc: 'Makes a new object of the class chosen in the settings. Every field, including the ones the class inherits from its parents, starts at the default value of its type.',
  evaluate: (_i, _c, cfg) => ({ object: { class: cfg.class, fields: structuredClone(cfg.defaults ?? {}) } satisfies ObjectValue }),
};

const objGet: NodeDef<{ field: string }> = {
  kind: 'obj.get', title: 'Get Field', category: 'Records', aliases: ['get field', 'read field', 'object field', 'unbundle object', 'property'], glyph: '.f',
  inputs: [{ id: 'object', label: 'object', type: anyObject() }],
  outputs: (c) => [{ id: 'value', label: c.field || 'value', type: { k: 'variant' } }],
  config: fieldOnly as z.ZodType<{ field: string }>, effects: 'pure', compileNode: buildGet,
  doc: "Reads one field of an object. The output takes the field's type from the class. A private field can be read only inside the methods of the class that declares it.",
  evaluate: (i, _c, cfg) => ({ value: asObject(i.object, 'Get Field').fields[cfg.field] }),
};

const objSet: NodeDef<{ field: string }> = {
  kind: 'obj.set', title: 'Set Field', category: 'Records', aliases: ['set field', 'write field', 'bundle object', 'update object'], glyph: '.f=',
  inputs: (c) => [{ id: 'object', label: 'object', type: anyObject() }, { id: 'value', label: c.field || 'value', type: { k: 'variant' } }],
  outputs: [{ id: 'object', label: 'object', type: anyObject() }],
  config: fieldOnly as z.ZodType<{ field: string }>, effects: 'pure', compileNode: buildSet,
  doc: 'Gives a copy of the object with one field replaced. The object on the wire is never changed in place, so other branches still see the old value. Private fields follow the same rule as Get Field.',
  evaluate: (i, _c, cfg) => {
    const o = asObject(i.object, 'Set Field');
    return { object: { class: o.class, fields: { ...o.fields, [cfg.field]: i.value } } satisfies ObjectValue };
  },
};

const objCall: NodeDef<{ class: string; method: string }> = {
  kind: 'obj.call', title: 'Call Method', category: 'Records', aliases: ['call method', 'method', 'invoke', 'dynamic dispatch', 'member'], glyph: '()',
  inputs: [{ id: 'object', label: 'object', type: anyObject() }],
  outputs: [{ id: 'object', label: 'object', type: anyObject() }],
  config: z.object({ class: z.string().default(''), method: z.string().default('') }), effects: 'pure', compileNode: buildCall,
  doc: "Calls a method of a class. Its inputs and outputs are the method program's connector, object first. A dynamic method runs the version that belongs to the object's own class: the nearest override found walking up from that class to the parents. A static method always runs the named class's method.",
  evaluate: () => {
    throw new Error('Call Method runs as a subprogram call.');
  },
};

const objCast: NodeDef<{ class: string; name?: string; parents?: Record<string, string | null> }> = {
  kind: 'obj.cast', title: 'Cast Object', category: 'Records', aliases: ['cast', 'to more specific class', 'to more generic class', 'downcast', 'as class'], glyph: 'as',
  inputs: [{ id: 'object', label: 'object', type: anyObject() }, { id: 'errIn', label: 'error in', type: ERR, optional: true }],
  outputs: (c) => [{ id: 'object', label: 'object', type: anyObject(c.class) }, { id: 'errOut', label: 'error out', type: ERR }],
  config: classOnly as z.ZodType<{ class: string; name?: string; parents?: Record<string, string | null> }>, effects: 'pure', compileNode: buildCast,
  doc: `Treats an object as the class chosen in the settings. It works when the object is of that class or of one of its children. Otherwise the output is the class default and error out carries code ${CAST_ERROR_CODE}.`,
  evaluate: (i, _c, cfg) => {
    const o = asObject(i.object, 'Cast Object');
    const seen = new Set<string>();
    for (let c: string | null | undefined = o.class; c && !seen.has(c); c = cfg.parents?.[c]) {
      if (c === cfg.class) return { object: o, errOut: { status: false, code: 0, source: '' } satisfies ErrorValue };
      seen.add(c);
    }
    throw Object.assign(new Error(`The object is not a ${cfg.name ?? cfg.class}.`), { code: CAST_ERROR_CODE });
  },
};

export const OBJECT_NODES: NodeDef<any>[] = [objNew, objGet, objSet, objCall, objCast];

export function registerObjects(reg: NodeRegistry): void {
  for (const d of OBJECT_NODES) reg.register(d);
}

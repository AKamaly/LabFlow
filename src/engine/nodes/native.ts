// Nodes that call foreign code: native.call (a C function in a shared library, through koffi in the native
// host process) and dotnet.new / call / get / set (.NET through the DotnetAdapter). All of them need the
// pack permission `native` (see ../native/policy.ts).
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import { nativeHost } from '../native/client';
import { dotnetAdapter } from '../native/dotnet';
import type { DotnetResult, NativeCallResult } from '../native/protocol';
import { nativeCallConfig, nativeInputs, nativeOutputs, toSignature, type NativeCallConfig } from '../native/signature';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';

const nativeCall: NodeDef<NativeCallConfig> = {
  kind: 'native.call', title: 'Call Library Function', category: 'Program',
  aliases: ['call library', 'dll', 'shared library', 'dylib', 'ffi', 'c function', 'native'], glyph: 'C()',
  inputs: nativeInputs, outputs: nativeOutputs, config: nativeCallConfig, effects: 'io',
  doc: 'Calls a C function in a shared library. The settings name the library (a path, or libc), the function, its return type and each argument with its type (i32, u32, i64, f64, f32, cstr, buffer or ptr) and direction. Inputs and out values get their own ports; 64-bit values and pointers travel as numbers. The call runs in a separate helper process, so a library that crashes fails this node with a message and leaves the program running. Abort stops a call that never returns.',
  evaluate: async (i, ctx, cfg) => {
    const values = cfg.args.map((a) => (a.dir === 'out' ? undefined : i[a.name]));
    const r = (await nativeHost().request(
      { t: 'native', sig: toSignature(cfg), values },
      { signal: ctx.signal, crashMessage: `The library ${cfg.lib} crashed in ${cfg.symbol}.` },
    )) as NativeCallResult;
    const out: Record<string, unknown> = { ...r.outs };
    if (cfg.ret !== 'void') out.ret = r.ret;
    return out;
  },
};

// ---- .NET ----------------------------------------------------------------

const DN_TYPES = ['f64', 'i32', 'bool', 'string', 'object'] as const;
type DnType = (typeof DN_TYPES)[number];
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TYPE_NAME = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_`]*)*$/;
const RESERVED = new Set(['object', 'ret', 'value']);

const paramsSchema = z
  .array(z.object({ name: z.string().regex(IDENT, 'A parameter name must be a plain identifier'), type: z.enum(DN_TYPES).default('f64') }))
  .max(16)
  .default([])
  .superRefine((ps, ctx) => {
    const seen = new Set<string>();
    ps.forEach((p, n) => {
      if (RESERVED.has(p.name)) ctx.addIssue({ code: 'custom', path: [n], message: `The name ${p.name} is taken by a port` });
      if (seen.has(p.name)) ctx.addIssue({ code: 'custom', path: [n], message: `Parameter name "${p.name}" is used twice` });
      seen.add(p.name);
    });
  });
type Param = { name: string; type: DnType };

const where = {
  assembly: z.string().default(''),
  type: z.string().default('').refine((t) => t === '' || TYPE_NAME.test(t), 'The type name must look like Namespace.Type'),
  static: z.boolean().default(false),
};
const needTypeWhenStatic = (c: { static: boolean; type: string }, ctx: z.RefinementCtx) => {
  if (c.static && !c.type) ctx.addIssue({ code: 'custom', path: ['type'], message: 'A static member needs its type name' });
};

/** .NET values on wires: object handles are text ids for objects that stay in the host. */
function dnDataType(t: DnType): DataType {
  return t === 'f64' ? { k: 'f64' } : t === 'i32' ? { k: 'i32' } : t === 'bool' ? { k: 'bool' } : { k: 'string' };
}
const LABEL: Record<DnType, string> = { f64: 'number', i32: 'whole number', bool: 'true/false', string: 'text', object: 'object' };

function fromDotnet(r: DotnetResult, want: DnType, what: string): unknown {
  if (want === 'object') {
    if (r.kind === 'object') return r.handle;
    if (r.value === null) return '';
    throw new Error(`${what} gave a plain value, not an object.`);
  }
  if (r.kind === 'object') throw new Error(`${what} gave an object, not a ${LABEL[want]}.`);
  const v = r.value;
  switch (want) {
    case 'f64':
      if (typeof v !== 'number') throw new Error(`${what} gave ${JSON.stringify(v)}, not a number.`);
      return v;
    case 'i32':
      if (!Number.isInteger(v)) throw new Error(`${what} gave ${JSON.stringify(v)}, not a whole number.`);
      return v;
    case 'bool':
      if (typeof v !== 'boolean') throw new Error(`${what} gave ${JSON.stringify(v)}, not true/false.`);
      return v;
    default:
      return v === null || v === undefined ? '' : String(v);
  }
}

const objectPort = (label = 'object'): PortDef => ({ id: 'object', label, type: { k: 'string' } });
const paramPorts = (ps: Param[]): PortDef[] => ps.map((p) => ({ id: p.name, label: p.name, type: dnDataType(p.type) }));
const target = (c: { assembly: string; type: string; static: boolean }, i: Record<string, unknown>) => ({
  ...(c.assembly ? { assembly: c.assembly } : {}),
  ...(c.type ? { type: c.type } : {}),
  ...(c.static ? {} : { handle: String(i.object ?? '') }),
});
const memberName = (c: { type: string }, m: string) => `${c.type || 'object'}.${m}`;

type NewCfg = { assembly: string; type: string; params: Param[] };
const dotnetNew: NodeDef<NewCfg> = {
  kind: 'dotnet.new', title: '.NET New Object', category: 'Program', aliases: ['.net', 'dotnet', 'constructor', 'new object', 'c#'], glyph: 'N+',
  inputs: (c) => paramPorts(c.params), outputs: [objectPort()],
  config: z.object({ assembly: where.assembly, type: z.string().regex(TYPE_NAME, 'The type name must look like Namespace.Type'), params: paramsSchema }),
  effects: 'io',
  doc: 'Makes a .NET object with the constructor that takes the listed parameters, and gives a reference to it for the other .NET nodes. Assembly is a path or an assembly name to load first; leave it empty for types in the base library. It needs a .NET 8 or newer runtime on the Mac, and runs in a helper process.',
  evaluate: async (i, ctx, c) => {
    const r = await dotnetAdapter().create({ ...target({ ...c, static: true }, i), args: c.params.map((p) => i[p.name]) }, ctx.signal);
    return { object: fromDotnet(r, 'object', `new ${c.type}`) };
  },
};

type CallCfg = { assembly: string; type: string; static: boolean; method: string; params: Param[]; ret: DnType | 'void' };
const dotnetCall: NodeDef<CallCfg> = {
  kind: 'dotnet.call', title: '.NET Call Method', category: 'Program', aliases: ['.net method', 'dotnet call', 'invoke method', 'c# method'], glyph: 'N()',
  inputs: (c) => [...(c.static ? [] : [objectPort()]), ...paramPorts(c.params)],
  outputs: (c) => [...(c.static ? [] : [objectPort()]), ...(c.ret === 'void' ? [] : [{ id: 'ret', label: 'return value', type: dnDataType(c.ret) }])],
  config: z
    .object({ ...where, method: z.string().regex(IDENT, 'The method name must be a plain identifier'), params: paramsSchema, ret: z.enum([...DN_TYPES, 'void']).default('void') })
    .superRefine(needTypeWhenStatic),
  effects: 'io',
  doc: 'Calls a method on a .NET object, or a static method on a type when static is on. Each listed parameter gets an input, and the return type sets the output (object gives a reference for other .NET nodes). A result of another type fails the node with a message.',
  evaluate: async (i, ctx, c) => {
    const what = memberName(c, c.method);
    const r = await dotnetAdapter().call({ ...target(c, i), method: c.method, args: c.params.map((p) => i[p.name]) }, ctx.signal);
    const out: Record<string, unknown> = c.static ? {} : { object: i.object };
    if (c.ret !== 'void') out.ret = fromDotnet(r, c.ret, what);
    return out;
  },
};

type PropCfg = { assembly: string; type: string; static: boolean; property: string; valueType: DnType };
const propConfig = z
  .object({ ...where, property: z.string().regex(IDENT, 'The property name must be a plain identifier'), valueType: z.enum(DN_TYPES).default('f64') })
  .superRefine(needTypeWhenStatic);

const dotnetGet: NodeDef<PropCfg> = {
  kind: 'dotnet.get', title: '.NET Get Property', category: 'Program', aliases: ['.net property', 'dotnet get', 'read property'], glyph: 'N.',
  inputs: (c) => (c.static ? [] : [objectPort()]),
  outputs: (c) => [...(c.static ? [] : [objectPort()]), { id: 'value', label: 'value', type: dnDataType(c.valueType) }],
  config: propConfig, effects: 'io',
  doc: 'Reads a property of a .NET object, or a static property of a type when static is on, as the value type in the settings.',
  evaluate: async (i, ctx, c) => {
    const r = await dotnetAdapter().get({ ...target(c, i), name: c.property }, ctx.signal);
    return { ...(c.static ? {} : { object: i.object }), value: fromDotnet(r, c.valueType, memberName(c, c.property)) };
  },
};

const dotnetSet: NodeDef<PropCfg> = {
  kind: 'dotnet.set', title: '.NET Set Property', category: 'Program', aliases: ['.net set', 'dotnet set', 'write property'], glyph: 'N=',
  inputs: (c) => [...(c.static ? [] : [objectPort()]), { id: 'value', label: 'value', type: dnDataType(c.valueType) }],
  outputs: (c) => (c.static ? [] : [objectPort()]),
  config: propConfig, effects: 'io',
  doc: 'Writes a property of a .NET object, or a static property of a type when static is on. The object passes through so later nodes run after the write.',
  evaluate: async (i, ctx, c) => {
    await dotnetAdapter().set({ ...target(c, i), name: c.property, value: i.value }, ctx.signal);
    return c.static ? {} : { object: i.object };
  },
};

export function registerNative(reg: NodeRegistry): void {
  for (const d of [nativeCall, dotnetNew, dotnetCall, dotnetGet, dotnetSet] as NodeDef<any>[]) reg.register(d);
}

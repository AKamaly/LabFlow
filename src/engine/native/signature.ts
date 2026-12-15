// The native.call config: its zod schema (checked when the program compiles) and the ports it implies.
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import type { PortDef } from '../registry';
import type { NativeArgSpec, NativeArgType, NativeSignature } from './protocol';

export const NATIVE_ARG_TYPES = ['i32', 'u32', 'i64', 'f64', 'f32', 'cstr', 'buffer', 'ptr'] as const satisfies readonly NativeArgType[];
const MAX_BUFFER = 16 * 1024 * 1024;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// C names, plus the @ ? $ characters that decorated Windows and C++ names use.
const SYMBOL = /^[A-Za-z_?@$][A-Za-z0-9_?@$]*$/;

const argSchema = z.object({
  name: z.string().regex(NAME, 'An argument name must be a plain identifier'),
  type: z.enum(NATIVE_ARG_TYPES),
  dir: z.enum(['in', 'out', 'inout']).default('in'),
  size: z.number().int().min(1).max(MAX_BUFFER).optional(),
});

export const nativeCallConfig = z
  .object({
    lib: z.string().min(1, 'Choose a library'),
    symbol: z.string().regex(SYMBOL, 'The function name is not a valid C name'),
    ret: z.enum(['void', 'i32', 'u32', 'i64', 'f64', 'f32', 'cstr', 'ptr']).default('void'),
    args: z.array(argSchema).max(32).default([]),
    callConv: z.enum(['cdecl', 'stdcall', 'fastcall', 'thiscall']).default('cdecl'),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    c.args.forEach((a, i) => {
      const at = (message: string) => ctx.addIssue({ code: 'custom', path: ['args', i], message });
      if (a.name === 'ret') at('The name ret is taken by the return value');
      if (seen.has(a.name)) at(`Argument name "${a.name}" is used twice`);
      seen.add(a.name);
      if ((a.type === 'cstr' || a.type === 'ptr') && a.dir !== 'in') at(`A ${a.type} argument can only be an input; use a buffer to get text or bytes back`);
      if (a.type === 'buffer' && a.dir === 'out' && !a.size) at(`The out buffer "${a.name}" needs a size in bytes`);
      if (a.type !== 'buffer' && a.size !== undefined) at(`Only a buffer argument takes a size`);
    });
  });

export type NativeCallConfig = z.infer<typeof nativeCallConfig>;

/** The wire type for each native type. 64-bit integers and pointers travel as numbers (exact up to 2^53). */
export function nativeDataType(t: NativeArgType): DataType {
  switch (t) {
    case 'i32':
      return { k: 'i32' };
    case 'u32':
      return { k: 'u32' };
    case 'cstr':
      return { k: 'string' };
    case 'buffer':
      return { k: 'array', of: { k: 'u32' } };
    default:
      return { k: 'f64' };
  }
}

export function nativeInputs(c: NativeCallConfig): PortDef[] {
  return c.args
    .filter((a) => a.dir !== 'out')
    .map((a) => ({ id: a.name, label: a.name, type: nativeDataType(a.type), ...(a.type === 'buffer' ? { optional: true, default: [] } : {}) }));
}

export function nativeOutputs(c: NativeCallConfig): PortDef[] {
  const ret: PortDef[] = c.ret === 'void' ? [] : [{ id: 'ret', label: 'return value', type: nativeDataType(c.ret) }];
  return [...ret, ...c.args.filter((a) => a.dir !== 'in').map((a) => ({ id: a.name, label: a.name, type: nativeDataType(a.type) }))];
}

export function toSignature(c: NativeCallConfig): NativeSignature {
  const args: NativeArgSpec[] = c.args.map((a) => ({ name: a.name, type: a.type, dir: a.dir, ...(a.size ? { size: a.size } : {}) }));
  return { lib: c.lib, symbol: c.symbol, ret: c.ret, args, callConv: c.callConv };
}

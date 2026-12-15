// Shared values files (.lfglobals): named, typed values any program in a project can read and write
// with global.read and global.write. The file holds the starting values; the engine keeps the live ones for a run.
import { z } from 'zod';
import { defaultValue, typeLabel, type DataType } from '../types/datatype';
import { dataTypeSchema, parseFile, type ParseResult } from './schema';
import { FORMAT_VERSIONS } from './migrate';

export interface GlobalValue { name: string; type: DataType; value: unknown }
export interface GlobalsDoc { format: 'labflow.globals'; version: 1; values: GlobalValue[] }

export const GLOBALS_EXT = '.lfglobals';

const NUMBER_KINDS = new Set(['f64', 'u8', 'i16', 'u16', 'i32', 'u32', 'time', 'i8', 'f32', 'ext']);
const INT_RANGE: Record<string, [number, number]> = {
  i8: [-128, 127], u8: [0, 255], i16: [-32768, 32767], u16: [0, 65535], i32: [-2147483648, 2147483647], u32: [0, 4294967295],
};

/** Why `v` does not fit `t` as stored in a file, or null when it fits. i64 is stored as a decimal string. */
export function valueProblem(t: DataType, v: unknown): string | null {
  const want = (what: string) => `needs ${what}, but holds ${JSON.stringify(v) ?? 'nothing'}`;
  if (NUMBER_KINDS.has(t.k)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return want('a number');
    const r = INT_RANGE[t.k];
    if (r && (!Number.isInteger(v) || v < r[0] || v > r[1])) return want(`a whole number from ${r[0]} to ${r[1]}`);
    return null;
  }
  switch (t.k) {
    case 'i64':
      return (typeof v === 'string' && /^-?\d+$/.test(v)) || (typeof v === 'number' && Number.isInteger(v)) ? null : want('a whole number');
    case 'u64':
      return (typeof v === 'string' && /^\d+$/.test(v) && BigInt(v) < 2n ** 64n) || (typeof v === 'number' && Number.isInteger(v) && v >= 0)
        ? null : want('a whole number from 0 to 2^64 - 1');
    case 'c128':
    case 'c64':
      return v && typeof v === 'object' && typeof (v as { re?: unknown }).re === 'number' && typeof (v as { im?: unknown }).im === 'number'
        ? null : want('a complex number { re, im }');
    case 'bool':
      return typeof v === 'boolean' ? null : want('true or false');
    case 'string':
    case 'path':
    case 'session':
      return typeof v === 'string' ? null : want('text');
    case 'enum':
      return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < t.items.length ? null : want(`a choice index from 0 to ${t.items.length - 1}`);
    case 'array': {
      if (!Array.isArray(v)) return want('a list');
      for (let i = 0; i < v.length; i++) {
        const p = valueProblem(t.of, v[i]);
        if (p) return `item ${i} ${p}`;
      }
      return null;
    }
    case 'record': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return want('a record');
      for (const f of t.fields) {
        const p = valueProblem(f.type, (v as Record<string, unknown>)[f.name]);
        if (p) return `field ${f.name} ${p}`;
      }
      return null;
    }
    case 'error': {
      const e = v as { status?: unknown; code?: unknown; source?: unknown } | null;
      return e && typeof e.status === 'boolean' && typeof e.code === 'number' && typeof e.source === 'string' ? null : want('an error value');
    }
    case 'waveform': {
      const w = v as { t0?: unknown; dt?: unknown; y?: unknown } | null;
      return w && typeof w.t0 === 'number' && typeof w.dt === 'number' && Array.isArray(w.y) ? null : want('a waveform');
    }
    case 'image':
    case 'void':
      return `cannot be a shared value (${typeLabel(t)})`;
    default:
      return null;
  }
}

export const globalsSchema: z.ZodType<GlobalsDoc> = z
  .object({
    format: z.literal('labflow.globals'),
    version: z.literal(FORMAT_VERSIONS['labflow.globals']),
    values: z.array(z.object({ name: z.string().min(1), type: dataTypeSchema, value: z.unknown() })),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    doc.values.forEach((g, i) => {
      if (seen.has(g.name)) ctx.addIssue({ code: 'custom', path: ['values', i, 'name'], message: `The name "${g.name}" is used twice.` });
      seen.add(g.name);
      const p = valueProblem(g.type, g.value);
      if (p) ctx.addIssue({ code: 'custom', path: ['values', i, 'value'], message: `${g.name} ${p}.` });
    });
  }) as z.ZodType<GlobalsDoc>;

export function parseGlobals(text: string): ParseResult<GlobalsDoc> {
  return parseFile(text, { noun: 'shared values file', format: 'labflow.globals', schema: globalsSchema });
}

/** 2-space indent, fixed key order, trailing newline. */
export function serializeGlobals(doc: GlobalsDoc): string {
  return JSON.stringify({
    format: doc.format,
    version: doc.version,
    values: doc.values.map((g) => ({ name: g.name, type: g.type, value: g.value })),
  }, null, 2) + '\n';
}

export function newGlobals(): GlobalsDoc {
  return { format: 'labflow.globals', version: 1, values: [] };
}

/** The run-time value of a stored entry (i64 becomes a bigint). */
export function liveValue(g: GlobalValue): unknown {
  if (g.type.k === 'i64' || g.type.k === 'u64') return BigInt(g.value as string | number);
  return g.value === undefined ? defaultValue(g.type) : structuredClone(g.value);
}

// JSON nodes: write any value as JSON, and read JSON into a typed value with a precise error.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import { defaultValue, typeLabel, type DataType, type ErrorValue } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry } from '../registry';
import { noErr } from './errflow';
import { parseIso } from './time-ext';

const S = { k: 'string' } as const;
const E = { k: 'error' } as const;

function ser(v: unknown, pretty: boolean, level: number): string {
  const nl = pretty ? `\n${'  '.repeat(level + 1)}` : '';
  const end = pretty ? `\n${'  '.repeat(level)}` : '';
  if (v === undefined || v === null || typeof v === 'function' || typeof v === 'symbol') return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) {
    return v.length ? `[${nl}${v.map((x) => ser(x, pretty, level + 1)).join(`,${nl}`)}${end}]` : '[]';
  }
  const entries = Object.entries(v as object).filter(([, x]) => x !== undefined && typeof x !== 'function');
  const colon = pretty ? ': ' : ':';
  return entries.length ? `{${nl}${entries.map(([k, x]) => `${JSON.stringify(k)}${colon}${ser(x, pretty, level + 1)}`).join(`,${nl}`)}${end}}` : '{}';
}

const stringify: NodeDef<{ pretty: boolean }> = {
  kind: 'json.stringify', title: 'Write JSON', category: 'Text', aliases: ['stringify', 'to json', 'json', 'serialize', 'encode json'], glyph: '{"}',
  inputs: [{ id: 'value', label: 'value', type: { any: true } }], outputs: [{ id: 'text', label: 'JSON text', type: S }],
  config: z.object({ pretty: z.boolean().default(false) }), effects: 'pure',
  doc: 'Writes any value as JSON text: numbers, text, true/false, lists and records. The pretty setting adds line breaks and two-space indents. Long integers are written in full, and not-a-number and infinity are written as null because JSON has no way to hold them.',
  evaluate: (i, _c, cfg) => ({ text: ser(i.value, cfg.pretty, 0) }),
};

// ---- parse ----

const jsonKind = (v: unknown): string => (v === null ? 'nothing' : Array.isArray(v) ? 'list' : typeof v === 'object' ? 'record' : typeof v === 'string' ? 'text'
  : typeof v === 'boolean' ? 'true/false' : 'number');

const INT_RANGE: Record<string, [number, number]> = {
  i8: [-128, 127], i32: [-(2 ** 31), 2 ** 31 - 1], u32: [0, 2 ** 32 - 1], u8: [0, 255], i16: [-32768, 32767], u16: [0, 65535],
};
const WAVEFORM: DataType = { k: 'record', fields: [{ name: 't0', type: { k: 'f64' } }, { name: 'dt', type: { k: 'f64' } }, { name: 'y', type: { k: 'array', of: { k: 'f64' } } }] };
const ERROR_REC: DataType = { k: 'record', fields: [{ name: 'status', type: { k: 'bool' } }, { name: 'code', type: { k: 'f64' } }, { name: 'source', type: S }] };

class Mismatch extends Error {}

function check(v: unknown, t: DataType, path: string): unknown {
  const bad = (found = jsonKind(v)): never => {
    throw new Mismatch(`${path} is ${found}, expected ${typeLabel(t)}`);
  };
  switch (t.k) {
    case 'f64':
    case 'ext':
      return typeof v === 'number' ? v : bad();
    case 'f32':
      return typeof v === 'number' ? Math.fround(v) : bad();
    case 'i8':
    case 'i32':
    case 'u32':
    case 'u8':
    case 'i16':
    case 'u16': {
      if (typeof v !== 'number') return bad();
      const [lo, hi] = INT_RANGE[t.k];
      return Number.isInteger(v) && v >= lo && v <= hi ? v : bad(String(v));
    }
    case 'i64':
      if (typeof v !== 'number') return bad();
      return Number.isInteger(v) ? BigInt(v) : bad(String(v));
    case 'u64':
      if (typeof v !== 'number') return bad();
      return Number.isInteger(v) && v >= 0 ? BigInt(v) : bad(String(v));
    case 'c64':
    case 'c128':
      if (typeof v === 'number') return { re: v, im: 0 };
      if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as any).re === 'number' && typeof (v as any).im === 'number') return { re: (v as any).re, im: (v as any).im };
      return bad();
    case 'bool':
      return typeof v === 'boolean' ? v : bad();
    case 'string':
    case 'path':
    case 'session':
      return typeof v === 'string' ? v : bad();
    case 'time': {
      if (typeof v === 'number') return v;
      const parsed = typeof v === 'string' ? parseIso(v) : null;
      return parsed ?? bad();
    }
    case 'enum': {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < t.items.length) return v;
      const at = typeof v === 'string' ? t.items.indexOf(v) : -1;
      return at >= 0 ? at : bad(typeof v === 'string' ? `"${v}"` : undefined);
    }
    case 'array': {
      if (!Array.isArray(v)) return bad();
      return v.map((x, n) => check(x, t.of, `${path}[${n}]`));
    }
    case 'record': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return bad();
      const out: Record<string, unknown> = {};
      for (const f of t.fields) {
        if (!Object.hasOwn(v, f.name)) throw new Mismatch(`${path}.${f.name} is missing, expected ${typeLabel(f.type)}`);
        out[f.name] = check((v as Record<string, unknown>)[f.name], f.type, `${path}.${f.name}`);
      }
      return out;
    }
    case 'waveform':
      return check(v, WAVEFORM, path);
    case 'error':
      return check(v, ERROR_REC, path);
    case 'void':
      return undefined;
  }
}

const parse: NodeDef<{ type: DataType }> = {
  kind: 'json.parse', title: 'Read JSON', category: 'Text', aliases: ['parse json', 'from json', 'json parse', 'decode json', 'json to value'], glyph: '"}"',
  inputs: [{ id: 'text', label: 'JSON text', type: S }],
  outputs: (c) => [{ id: 'value', label: 'value', type: c.type }, { id: 'errOut', label: 'error', type: E }],
  config: z.object({ type: dataTypeSchema.default({ k: 'f64' }) }), effects: 'pure',
  doc: 'Reads JSON text into a value of the type chosen in the type setting (a number by default). Fields in the JSON that the type does not list are ignored. When the JSON does not fit the type, the value is the default for that type and the error output has code 5501 and names the first mismatch, such as "$.readings[2] is text, expected number". Text that is not JSON at all gives code 5502. Whole numbers above 2 to the 53rd lose digits in the JSON reader before this node sees them.',
  evaluate: (i, _c, cfg) => {
    let raw: unknown;
    try {
      raw = JSON.parse(String(i.text));
    } catch (e) {
      return { value: defaultValue(cfg.type), errOut: { status: true, code: 5502, source: `Invalid JSON: ${(e as Error).message}` } satisfies ErrorValue };
    }
    try {
      return { value: check(raw, cfg.type, '$'), errOut: noErr() };
    } catch (e) {
      if (!(e instanceof Mismatch)) throw e;
      return { value: defaultValue(cfg.type), errOut: { status: true, code: 5501, source: e.message } satisfies ErrorValue };
    }
  },
};

/** Call Python checks its JSON result against the chosen type the same way. */
export { check as checkJsonValue, Mismatch as JsonMismatch };

export function registerJson(reg: NodeRegistry): void {
  reg.register(stringify);
  reg.register(parse);
}

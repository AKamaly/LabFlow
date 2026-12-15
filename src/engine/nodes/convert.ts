// Conversion nodes. Integer conversions follow LabVIEW: a floating point input rounds to the nearest whole
// number (halves to even) and SATURATES at the ends of the range (300.0 to a byte is 255), while an integer input
// WRAPS, keeping the low bits (300 as an i32 to a byte is 44). The compiler tells the node which kind is wired
// (inferConfig). Without that (a node run on its own) a whole number wraps, a fraction saturates, and
// not-a-number and infinity give 0. In a compiled program not-a-number gives 0 and infinity saturates.
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import { convertNumber, isIntKind, type NumericKind } from '../../shared/types/numeric';
import type { NodeDef, NodeRegistry } from '../registry';
import { real } from './math-ext';
import { isComplex } from './num-ops';
import { roundHalfEven } from './numeric';
import { broadcast } from './util';

const S = { k: 'string' } as const;
const B = { k: 'bool' } as const;
const N = { numeric: true } as const;

function toBig(v: unknown, who: string): bigint {
  if (typeof v === 'bigint') return v;
  const n = real(v, who);
  return Number.isFinite(n) ? BigInt(roundHalfEven(n)) : 0n;
}

/** Wraps a value to a fixed-width integer. Widths up to 32 bits give a number, 64 bits gives a bigint. */
export function wrapInt(v: unknown, bits: 8 | 16 | 32 | 64, signed: boolean, who: string): number | bigint {
  const b = toBig(v, who);
  const r = signed ? BigInt.asIntN(bits, b) : BigInt.asUintN(bits, b);
  return bits === 64 ? r : Number(r);
}

/** The element kind of a wired type (the innermost list element). */
function elementKind(t: DataType | undefined): string | undefined {
  let cur = t;
  while (cur?.k === 'array') cur = cur.of;
  return cur?.k;
}

// The compiler records the wired element kind under this key. It is not a declared setting, so the editor never
// shows it and a saved file never holds it.
const FROM = '__from';
const convCfg = z.looseObject({});
type ConvCfg = Record<string, unknown>;
const inferFrom = (config: Record<string, unknown>, inTypes: Record<string, DataType | undefined>) =>
  ({ config: { ...config, [FROM]: elementKind(inTypes.x) } });

/** One element converted to `to`, given the source kind when the compiler knows it. */
export function convertElement(x: unknown, to: NumericKind, from: string | undefined, who: string): unknown {
  if (isComplex(x) && to !== 'c64' && to !== 'c128') real(x, who);   // refused with a clear message
  if (from === undefined && typeof x === 'number' && !Number.isFinite(x) && isIntKind(to)) return to === 'i64' || to === 'u64' ? 0n : 0;
  return convertNumber(x, to, from);
}

const INT_KINDS = [
  { kind: 'conv.toI8', title: 'To Signed Byte', k: 'i8', bits: 8, signed: true, aliases: ['to i8', 'int8', 'signed byte', 'sbyte'] },
  { kind: 'conv.toI32', title: 'To Integer', k: 'i32', bits: 32, signed: true, aliases: ['to i32', 'to int', 'integer'] },
  { kind: 'conv.toU32', title: 'To Unsigned Integer', k: 'u32', bits: 32, signed: false, aliases: ['to u32', 'to uint', 'unsigned'] },
  { kind: 'conv.toU8', title: 'To Byte', k: 'u8', bits: 8, signed: false, aliases: ['to u8', 'to byte', 'uint8'] },
  { kind: 'conv.toI16', title: 'To Small Integer', k: 'i16', bits: 16, signed: true, aliases: ['to i16', 'short', 'int16'] },
  { kind: 'conv.toU16', title: 'To Unsigned Small Integer', k: 'u16', bits: 16, signed: false, aliases: ['to u16', 'ushort', 'uint16'] },
  { kind: 'conv.toI64', title: 'To Long Integer', k: 'i64', bits: 64, signed: true, aliases: ['to i64', 'long', 'int64'] },
  { kind: 'conv.toU64', title: 'To Unsigned Long Integer', k: 'u64', bits: 64, signed: false, aliases: ['to u64', 'uint64', 'unsigned long', 'quad'] },
] as const;

const intNode = (d: (typeof INT_KINDS)[number]): NodeDef<ConvCfg> => ({
  kind: d.kind, title: d.title, category: 'Math', aliases: [...d.aliases], glyph: d.k,
  inputs: [{ id: 'x', label: 'x', type: N }], outputs: [{ id: 'value', label: d.k, type: { shapeOf: 'x', el: { k: d.k } as DataType } }],
  config: convCfg, inferConfig: inferFrom, effects: 'pure',
  doc: `Converts a number to the ${d.k} type (${d.signed ? 'signed' : 'unsigned'}, ${d.bits} bits). From a floating point number, fractions round to the nearest whole number (halves go to the even neighbour) and a value outside the range is held at the nearest end, so 300.0 as a byte is 255 and -3.0 is 0. From a whole number type the value wraps around instead, keeping the low bits, so the integer 300 as a byte is 44. Not-a-number gives 0.${d.bits === 64 ? ' The result is exact: a 64-bit value never passes through a floating point number.' : ''} Lists convert element by element.`,
  evaluate: (i, _c, cfg) => ({ value: broadcast([i.x], ([x]) => convertElement(x, d.k, cfg[FROM] as string | undefined, d.title)) }),
});

const FLOAT_KINDS = [
  { kind: 'conv.toF32', title: 'To Single', k: 'f32', aliases: ['to sgl', 'to single', 'to float32', 'float32', 'single precision'],
    doc: 'Converts a number to a single-precision (32-bit) floating point number. The value is rounded to the nearest number a 32-bit float can hold, so 0.1 becomes 0.100000001490116. Lists convert element by element.' },
  { kind: 'conv.toExt', title: 'To Extended', k: 'ext', aliases: ['to ext', 'extended', 'extended precision', 'long double'],
    doc: 'Converts a number to the extended-precision type. In LabFlow an extended number is held as a 64-bit double, so it has the same precision as a number: the type exists so programs that use it keep their types. Lists convert element by element.' },
  { kind: 'conv.toC64', title: 'To Complex Single', k: 'c64', aliases: ['to csg', 'complex single', 'complex64'],
    doc: 'Converts a number to a single-precision complex number. A real number becomes the real part with an imaginary part of 0; both parts are rounded to 32-bit floats. Lists convert element by element.' },
  { kind: 'conv.toC128', title: 'To Complex Double', k: 'c128', aliases: ['to cdb', 'complex double', 'complex128', 'to complex'],
    doc: 'Converts a number to a double-precision complex number. A real number becomes the real part with an imaginary part of 0, and a single-precision complex number widens. Lists convert element by element.' },
] as const;

const floatNode = (d: (typeof FLOAT_KINDS)[number]): NodeDef<ConvCfg> => ({
  kind: d.kind, title: d.title, category: 'Math', aliases: [...d.aliases], glyph: d.k,
  inputs: [{ id: 'x', label: 'x', type: N }], outputs: [{ id: 'value', label: d.k, type: { shapeOf: 'x', el: { k: d.k } as DataType } }],
  config: convCfg, effects: 'pure', doc: d.doc,
  evaluate: (i) => ({ value: broadcast([i.x], ([x]) => convertElement(x, d.k, undefined, d.title)) }),
});

const toF64: NodeDef = {
  kind: 'conv.toF64', title: 'To Number', category: 'Math', aliases: ['to f64', 'to float', 'to double', 'float'], glyph: 'f64',
  inputs: [{ id: 'x', label: 'x', type: N }], outputs: [{ id: 'value', label: 'number', type: { shapeOf: 'x', el: { k: 'f64' } } }], effects: 'pure',
  doc: 'Converts any real number type, including a long integer, to a floating point number. A long integer above 2 to the 53rd loses its low digits.',
  evaluate: (i) => ({ value: broadcast([i.x], ([x]) => real(x, 'To Number')) }),
};

const toBool: NodeDef = {
  kind: 'conv.toBool', title: 'To True/False', category: 'Math', aliases: ['to bool', 'to boolean', 'nonzero', 'truthy'], glyph: 'T/F',
  inputs: [{ id: 'x', label: 'value', type: { any: true } }], outputs: [{ id: 'value', label: 'true/false', type: B }], effects: 'pure',
  doc: 'Turns a value into true or false. A number is true when it is not 0 and not not-a-number. Text is true for true, 1, yes or on (any case), and false for anything else. A true/false value passes through.',
  evaluate: (i) => {
    const x = i.x;
    if (typeof x === 'boolean') return { value: x };
    if (typeof x === 'bigint') return { value: x !== 0n };
    if (typeof x === 'number') return { value: x !== 0 && !Number.isNaN(x) };
    if (typeof x === 'string') return { value: ['true', '1', 'yes', 'on'].includes(x.trim().toLowerCase()) };
    return { value: false };
  },
};

const bytesToText: NodeDef = {
  kind: 'conv.bytesToText', title: 'Bytes to Text', category: 'Math', aliases: ['bytes to string', 'decode', 'utf8 decode'], glyph: 'b>a',
  inputs: [{ id: 'bytes', label: 'bytes', type: { arrayOf: N } }], outputs: [{ id: 'text', label: 'text', type: S }], effects: 'pure',
  doc: 'Reads a list of bytes as UTF-8 text. Each number is reduced to 0 to 255 first, and bytes that are not valid UTF-8 become the replacement character.',
  evaluate: (i) => ({ text: new TextDecoder('utf-8').decode(Uint8Array.from((i.bytes as unknown[]).map((b) => Number(wrapInt(b, 8, false, 'Bytes to Text'))))) }),
};

const textToBytes: NodeDef = {
  kind: 'conv.textToBytes', title: 'Text to Bytes', category: 'Math', aliases: ['string to bytes', 'encode', 'utf8 encode'], glyph: 'a>b',
  inputs: [{ id: 'text', label: 'text', type: S }], outputs: [{ id: 'bytes', label: 'bytes', type: { k: 'array', of: { k: 'u8' } } }], effects: 'pure',
  doc: 'Writes text as a list of UTF-8 bytes. Characters outside plain ASCII take two to four bytes.',
  evaluate: (i) => ({ bytes: [...new TextEncoder().encode(String(i.text))] }),
};

const BITS = z.union([z.literal(8), z.literal(16), z.literal(32), z.literal(64)]);
const I64 = { k: 'i64' } as const;

function radixText(x: unknown, radix: 2 | 16, bits: 8 | 16 | 32 | 64, who: string): string {
  const n = typeof x === 'bigint' ? x : Number.isInteger(x) ? BigInt(x as number) : null;
  if (n === null) throw new Error(`${who} needs a whole number, got ${String(x)}.`);
  return (n < 0n ? BigInt.asUintN(bits, n) : n).toString(radix);
}

const numToHex: NodeDef<{ digits: number; upper: boolean; bits: 8 | 16 | 32 | 64 }> = {
  kind: 'conv.numToHex', title: 'Number to Hex', category: 'Math', aliases: ['to hex', 'hex', 'hexadecimal'], glyph: '0x',
  inputs: [{ id: 'x', label: 'x', type: I64 }], outputs: [{ id: 'text', label: 'hex text', type: S }],
  config: z.object({ digits: z.number().int().min(0).max(64).default(0), upper: z.boolean().default(true), bits: BITS.default(32) }), effects: 'pure',
  doc: 'Writes a whole number in hexadecimal. The digits setting pads with zeros to a minimum width. A negative number is written in two\'s complement at the chosen bit width (8, 16, 32 or 64). A fraction is an error.',
  evaluate: (i, _c, cfg) => {
    const t = radixText(i.x, 16, cfg.bits, 'Number to Hex').padStart(cfg.digits, '0');
    return { text: cfg.upper ? t.toUpperCase() : t };
  },
};

const numToBinary: NodeDef<{ digits: number; bits: 8 | 16 | 32 | 64 }> = {
  kind: 'conv.numToBinary', title: 'Number to Binary', category: 'Math', aliases: ['to binary', 'binary', 'bits text'], glyph: '0b',
  inputs: [{ id: 'x', label: 'x', type: I64 }], outputs: [{ id: 'text', label: 'binary text', type: S }],
  config: z.object({ digits: z.number().int().min(0).max(64).default(0), bits: BITS.default(32) }), effects: 'pure',
  doc: 'Writes a whole number as a string of 0 and 1. The digits setting pads with zeros to a minimum width. A negative number is written in two\'s complement at the chosen bit width. A fraction is an error.',
  evaluate: (i, _c, cfg) => ({ text: radixText(i.x, 2, cfg.bits, 'Number to Binary').padStart(cfg.digits, '0') }),
};

const HEX_OUT = { f64: { k: 'f64' }, i64: I64, u32: { k: 'u32' } } as const;
const hexToNum: NodeDef<{ as: keyof typeof HEX_OUT }> = {
  kind: 'conv.hexToNum', title: 'Hex to Number', category: 'Math', aliases: ['from hex', 'parse hex', 'hex to number'], glyph: '0x>n',
  inputs: [{ id: 'text', label: 'hex text', type: S }],
  outputs: (c) => [{ id: 'value', label: 'number', type: HEX_OUT[c.as] }, { id: 'ok', label: 'valid', type: B }],
  config: z.object({ as: z.enum(['f64', 'i64', 'u32']).default('f64') }), effects: 'pure',
  doc: 'Reads hexadecimal text, with or without a 0x prefix and with surrounding spaces. The as setting picks the result type: f64 (the default, exact up to 13 digits), u32 for up to 8 digits, or i64 for up to 16 digits read as two\'s complement. Text that is not valid hex, or too long for the type, gives 0 and valid is false.',
  evaluate: (i, _c, cfg) => {
    const s = String(i.text).trim().replace(/^0x/i, '');
    const bad = { value: cfg.as === 'i64' ? 0n : 0, ok: false };
    if (!/^[0-9a-fA-F]{1,16}$/.test(s)) return bad;
    const n = BigInt(`0x${s}`);
    if (cfg.as === 'i64') return { value: BigInt.asIntN(64, n), ok: true };
    if (cfg.as === 'u32') return n <= 0xffffffffn ? { value: Number(n), ok: true } : bad;
    return n <= BigInt(Number.MAX_SAFE_INTEGER) ? { value: Number(n), ok: true } : bad;
  },
};

const PREFIXES: Record<number, string> = {
  [-24]: 'y', [-21]: 'z', [-18]: 'a', [-15]: 'f', [-12]: 'p', [-9]: 'n', [-6]: 'µ', [-3]: 'm', 0: '', 3: 'k', 6: 'M', 9: 'G', 12: 'T', 15: 'P', 18: 'E', 21: 'Z', 24: 'Y',
};

const trimZeros = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);

/** 3.3e-3 gives "3.3 m". Exported for the report and table nodes. */
export function engineering(x: number, digits = 3, unit = '', trim = true): string {
  const tail = (prefix: string) => (prefix || unit ? ` ${prefix}${unit}` : '');
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x < 0 ? '-Infinity' : 'Infinity';
  if (x === 0) return `0${tail('')}`;
  const a = Math.abs(x);
  let exp3 = Math.floor(Math.log10(a) / 3) * 3;
  const mantissa = (e: number) => {
    const s = (a / Math.pow(10, e)).toPrecision(digits);
    return { s, v: Number(s) };
  };
  let m = mantissa(exp3);
  if (m.v >= 1000) {
    exp3 += 3;
    m = mantissa(exp3);
  }
  if (exp3 < -24 || exp3 > 24) {
    const t = x.toPrecision(digits);
    return (trim ? t.replace(/\.?0+e/, 'e') : t) + tail('');
  }
  const body = m.s.includes('e') ? String(m.v) : trim ? trimZeros(m.s) : m.s;
  return `${x < 0 ? '-' : ''}${body}${tail(PREFIXES[exp3])}`;
}

const engNode: NodeDef<{ digits: number; unit: string; trim: boolean }> = {
  kind: 'conv.engineering', title: 'Engineering Notation', category: 'Math', aliases: ['engineering', 'si prefix', 'milli', 'kilo', 'format si'], glyph: 'eng',
  inputs: [{ id: 'x', label: 'x', type: { k: 'f64' } }], outputs: [{ id: 'text', label: 'text', type: S }],
  config: z.object({ digits: z.number().int().min(1).max(15).default(3), unit: z.string().default(''), trim: z.boolean().default(true) }), effects: 'pure',
  doc: 'Writes a number with an SI prefix so the digits stay between 1 and 999: 0.0033 becomes "3.3 m" and 4700 becomes "4.7 k". The digits setting is the number of significant digits, unit adds a unit after the prefix, and trim drops trailing zeros. Values beyond the prefix range use exponent form.',
  evaluate: (i, _c, cfg) => ({ text: engineering(Number(i.x), cfg.digits, cfg.unit, cfg.trim) }),
};

export function registerConvert(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [toF64, ...INT_KINDS.map(intNode), ...FLOAT_KINDS.map(floatNode), toBool, bytesToText, textToBytes, numToHex, hexToNum, numToBinary, engNode];
  for (const d of defs) reg.register(d);
}

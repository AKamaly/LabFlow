// Bit nodes. They work on whole numbers only. The width (bits) and signedness are settings, because
// a number on a wire does not say how wide it is: the default is a signed 32-bit integer. Results wrap
// to the width, and 64-bit values are long integers (bigint).
import { z } from 'zod';
import type { NodeDef, NodeRegistry } from '../registry';
import { broadcast } from './util';

type Bits = 8 | 16 | 32 | 64;
interface BitCfg { bits: Bits; signed: boolean }
const N = { numeric: true } as const;
const I = { k: 'i32' } as const;
const cfgSchema = z.object({
  bits: z.union([z.literal(8), z.literal(16), z.literal(32), z.literal(64)]).default(32),
  signed: z.boolean().default(true),
});

/** The value as an unsigned bit pattern of the configured width. */
function rep(v: unknown, c: BitCfg): bigint {
  const n = typeof v === 'bigint' ? v : Number.isInteger(v) ? BigInt(v as number) : null;
  if (n === null) throw new Error(`Bit nodes need whole numbers, got ${String(v)}.`);
  return BigInt.asUintN(c.bits, n);
}

function back(r: bigint, c: BitCfg): number | bigint {
  const v = c.signed ? BigInt.asIntN(c.bits, r) : BigInt.asUintN(c.bits, r);
  return c.bits === 64 ? v : Number(v);
}

function count(v: unknown): number {
  const n = typeof v === 'bigint' ? Number(v) : Number(v);
  if (!Number.isInteger(n)) throw new Error(`Bit nodes need whole numbers, got ${String(v)}.`);
  if (n < 0) throw new Error('A shift or rotate count cannot be negative.');
  return n;
}

function bitIndex(v: unknown, c: BitCfg): bigint {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n >= c.bits) throw new Error(`Bit ${String(v)} is outside 0 to ${c.bits - 1}.`);
  return BigInt(n);
}

const WIDTH_DOC = 'The bits setting (8, 16, 32 or 64) and the signed setting give the integer width; the default is signed 32-bit and results wrap to that width.';

function binary(kind: string, title: string, glyph: string, aliases: string[], doc: string, f: (a: bigint, b: bigint) => bigint): NodeDef<BitCfg> {
  return {
    kind, title, category: 'Logic', aliases, glyph,
    inputs: [{ id: 'a', label: 'a', type: N }, { id: 'b', label: 'b', type: N }], outputs: [{ id: 'value', label: 'result', type: { sameAs: 'a' } }],
    config: cfgSchema, effects: 'pure', doc: `${doc} ${WIDTH_DOC}`,
    evaluate: (i, _c, cfg) => ({ value: broadcast([i.a, i.b], ([a, b]) => back(f(rep(a, cfg), rep(b, cfg)), cfg)) }),
  };
}

function shift(kind: string, title: string, glyph: string, aliases: string[], doc: string, f: (x: bigint, n: number, c: BitCfg) => bigint): NodeDef<BitCfg> {
  return {
    kind, title, category: 'Logic', aliases, glyph,
    inputs: [{ id: 'x', label: 'x', type: N }, { id: 'n', label: 'count', type: I }], outputs: [{ id: 'value', label: 'result', type: { sameAs: 'x' } }],
    config: cfgSchema, effects: 'pure', doc: `${doc} ${WIDTH_DOC}`,
    evaluate: (i, _c, cfg) => {
      const n = count(i.n);
      return { value: broadcast([i.x], ([x]) => back(f(rep(x, cfg), n, cfg), cfg)) };
    },
  };
}

const rotl = (x: bigint, n: number, c: BitCfg): bigint => {
  const k = BigInt(n % c.bits);
  return BigInt.asUintN(c.bits, (x << k) | (x >> (BigInt(c.bits) - k)));
};

function bitOp(kind: string, title: string, glyph: string, aliases: string[], doc: string, f: (x: bigint, m: bigint) => bigint): NodeDef<BitCfg> {
  return {
    kind, title, category: 'Logic', aliases, glyph,
    inputs: [{ id: 'x', label: 'x', type: N }, { id: 'bit', label: 'bit', type: I }], outputs: [{ id: 'value', label: 'result', type: { sameAs: 'x' } }],
    config: cfgSchema, effects: 'pure', doc: `${doc} ${WIDTH_DOC}`,
    evaluate: (i, _c, cfg) => {
      const m = 1n << bitIndex(i.bit, cfg);
      return { value: broadcast([i.x], ([x]) => back(f(rep(x, cfg), m), cfg)) };
    },
  };
}

const not: NodeDef<BitCfg> = {
  kind: 'bit.not', title: 'Bitwise Not', category: 'Logic', aliases: ['bit not', 'complement', 'invert bits', '~'], glyph: '~',
  inputs: [{ id: 'x', label: 'x', type: N }], outputs: [{ id: 'value', label: 'result', type: { sameAs: 'x' } }],
  config: cfgSchema, effects: 'pure', doc: `Flips every bit. ${WIDTH_DOC}`,
  evaluate: (i, _c, cfg) => ({ value: broadcast([i.x], ([x]) => back(~rep(x, cfg), cfg)) }),
};

const test: NodeDef<BitCfg> = {
  kind: 'bit.test', title: 'Test Bit', category: 'Logic', aliases: ['bit test', 'is bit set', 'get bit'], glyph: 'x[n]',
  inputs: [{ id: 'x', label: 'x', type: { k: 'i64' } }, { id: 'bit', label: 'bit', type: I }], outputs: [{ id: 'value', label: 'set', type: { k: 'bool' } }],
  config: cfgSchema, effects: 'pure', doc: `Tells whether one bit is set. Bit 0 is the least significant bit. A bit number outside the width is an error. ${WIDTH_DOC}`,
  evaluate: (i, _c, cfg) => ({ value: (rep(i.x, cfg) & (1n << bitIndex(i.bit, cfg))) !== 0n }),
};

export function registerBits(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [
    binary('bit.and', 'Bitwise And', '&', ['bit and', '&', 'mask'], 'Keeps the bits that are set in both numbers.', (a, b) => a & b),
    binary('bit.or', 'Bitwise Or', '|', ['bit or', '|'], 'Sets the bits that are set in either number.', (a, b) => a | b),
    binary('bit.xor', 'Bitwise Xor', '^', ['bit xor', 'exclusive or'], 'Sets the bits that differ between the two numbers.', (a, b) => a ^ b),
    not,
    shift('bit.shl', 'Shift Left', '<<', ['shift left', 'shl', '<<'], 'Moves the bits left by a count and fills with zeros. A count of the width or more gives 0.', (x, n, c) => (n >= c.bits ? 0n : x << BigInt(n))),
    shift('bit.shr', 'Shift Right', '>>', ['shift right', 'shr', '>>'], 'Moves the bits right by a count. A signed number keeps its sign bit (arithmetic shift) and an unsigned number fills with zeros.', (x, n, c) => {
      const v = c.signed ? BigInt.asIntN(c.bits, x) : x;
      return v >> BigInt(Math.min(n, c.bits));
    }),
    shift('bit.rotl', 'Rotate Left', 'rotl', ['rotate left', 'rol'], 'Moves the bits left by a count, and the bits that fall off the top come back in at the bottom.', rotl),
    shift('bit.rotr', 'Rotate Right', 'rotr', ['rotate right', 'ror'], 'Moves the bits right by a count, and the bits that fall off the bottom come back in at the top.', (x, n, c) => rotl(x, c.bits - (n % c.bits), c)),
    test,
    bitOp('bit.set', 'Set Bit', 'set', ['bit set', 'set bit'], 'Sets one bit to 1. Bit 0 is the least significant bit.', (x, m) => x | m),
    bitOp('bit.clear', 'Clear Bit', 'clr', ['bit clear', 'clear bit'], 'Sets one bit to 0. Bit 0 is the least significant bit.', (x, m) => x & ~m),
  ];
  for (const d of defs) reg.register(d);
}

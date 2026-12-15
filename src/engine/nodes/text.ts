// Text nodes.
import { z } from 'zod';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { indexedIds } from './util';
import { checkTextLength } from '../limits';

const S = { k: 'string' } as const;
const F = { k: 'f64' } as const;

// ---- printf subset: %d %i %f %.Nf %e %.Ne %s %x %% ----

type Piece = { lit: string } | { conv: 'd' | 'i' | 'f' | 'e' | 's' | 'x'; prec?: number };

/** Splits a pattern into literals and conversions. Returns the offending spec text when one is not supported. */
export function parsePattern(pattern: string): { pieces: Piece[] } | { bad: string } {
  const pieces: Piece[] = [];
  const re = /%(\.\d+)?(.?)/gs;
  let last = 0;
  for (let m = re.exec(pattern); m; m = re.exec(pattern)) {
    if (m.index > last) pieces.push({ lit: pattern.slice(last, m.index) });
    last = m.index + m[0].length;
    const prec = m[1] ? Number(m[1].slice(1)) : undefined;
    const c = m[2];
    if (c === '%' && prec === undefined) pieces.push({ lit: '%' });
    else if (c.length === 1 && 'disxfe'.includes(c) && (prec === undefined || c === 'f' || c === 'e')) {
      pieces.push({ conv: c as 'd', prec });
    } else return { bad: m[0] };
  }
  if (last < pattern.length) pieces.push({ lit: pattern.slice(last) });
  return { pieces };
}

function expo(x: number, prec: number): string {
  return x.toExponential(prec).replace(/e([+-])(\d)$/, 'e$10$2');
}

export function formatPattern(pattern: string, args: unknown[]): string {
  const p = parsePattern(pattern);
  if ('bad' in p) throw new Error(`Format pattern has ${p.bad}, which is not supported`);
  let n = 0;
  return p.pieces.map((pc) => {
    if ('lit' in pc) return pc.lit;
    const v = args[n++];
    switch (pc.conv) {
      case 'd':
      case 'i':
        return typeof v === 'bigint' ? v.toString() : String(Math.trunc(Number(v)));
      case 'f':
        return Number(v).toFixed(pc.prec ?? 6);
      case 'e':
        return expo(Number(v), pc.prec ?? 6);
      case 'x':
        // An i64 shows all 64 bits (negative as two's complement); other numbers their low 32 bits.
        return typeof v === 'bigint' ? BigInt.asUintN(64, v).toString(16) : (Math.trunc(Number(v)) >>> 0).toString(16);
      case 's':
        return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint' ? String(v)
          : JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
    }
  }).join('');
}

const patternSchema = (def: string) => z.string().default(def).superRefine((v, ctx) => {
  const p = parsePattern(v);
  if ('bad' in p) ctx.addIssue({ code: 'custom', message: `Format pattern has ${p.bad}, which is not supported` });
});

const countSchema = z.object({ count: z.number().int().min(1).max(64).default(2) });

const concat: NodeDef<{ count: number }> = {
  kind: 'str.concat', title: 'Join Text', category: 'Text', aliases: ['concat', 'concatenate', 'join', 'append', '+'], glyph: 'a+b',
  inputs: (c) => indexedIds(c.count).map((id, n): PortDef => ({ id, label: `text ${n + 1}`, type: S, optional: true, default: '' })),
  outputs: [{ id: 'value', label: 'joined', type: S }],
  config: countSchema, effects: 'pure',
  doc: 'Joins its inputs into one piece of text, in order. The count setting sets how many inputs it has. An unwired input counts as empty text.',
  evaluate: (i, _c, cfg) => {
    const parts = indexedIds(cfg.count).map((id) => String(i[id] ?? ''));
    checkTextLength(parts.reduce((n, p) => n + p.length, 0), 'Join Text');
    return { value: parts.join('') };
  },
};

const length: NodeDef = {
  kind: 'str.length', title: 'Text Length', category: 'Text', aliases: ['length', 'len', 'size'], glyph: 'len',
  inputs: [{ id: 'text', label: 'text', type: S }], outputs: [{ id: 'value', label: 'length', type: { k: 'i32' } }], effects: 'pure',
  doc: 'Counts the characters in a piece of text.',
  evaluate: (i) => ({ value: [...String(i.text)].length }),
};

const format: NodeDef<{ pattern: string }> = {
  kind: 'str.format', title: 'Format Text', category: 'Text', aliases: ['format', 'printf', 'sprintf', 'format into string'], glyph: '%',
  inputs: (c) => {
    const p = parsePattern(c.pattern);
    if ('bad' in p) return [];
    return p.pieces.filter((x) => 'conv' in x).map((x, n): PortDef => ({
      id: `in${n}`, label: `value ${n + 1}`, type: 'conv' in x && x.conv === 's' ? { any: true } : F,
    }));
  },
  outputs: [{ id: 'value', label: 'text', type: S }],
  config: z.object({ pattern: patternSchema('%s') }), effects: 'pure',
  doc: 'Builds text from a pattern and values. The pattern supports %d and %i for whole numbers, %f and %.2f for fixed decimals, %e and %.3e for exponent form, %s for text, %x for hexadecimal, and %% for a percent sign. One input appears for each value in the pattern.',
  evaluate: (i, _c, cfg) => {
    const p = parsePattern(cfg.pattern);
    const count = 'pieces' in p ? p.pieces.filter((x) => 'conv' in x).length : 0;
    return { value: formatPattern(cfg.pattern, Array.from({ length: count }, (_, n) => i[`in${n}`])) };
  },
};

const NUM = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const parseNumber: NodeDef = {
  kind: 'str.parseNumber', title: 'Parse Number', category: 'Text', aliases: ['parse', 'scan', 'to number', 'text to number'], glyph: '"1"',
  inputs: [{ id: 'text', label: 'text', type: S }],
  outputs: [{ id: 'value', label: 'number', type: F }, { id: 'ok', label: 'found', type: { k: 'bool' } }], effects: 'pure',
  doc: 'Reads the first number in a piece of text, including forms like +3.30E+00. When no number is found the value is not-a-number and found is false. Useful for instrument replies.',
  evaluate: (i) => {
    const m = NUM.exec(String(i.text));
    return m ? { value: Number(m[0]), ok: true } : { value: NaN, ok: false };
  },
};

const fromNumber: NodeDef<{ format: string }> = {
  kind: 'str.fromNumber', title: 'Number to Text', category: 'Text', aliases: ['to string', 'number to text', 'tostring'], glyph: '1"',
  inputs: [{ id: 'x', label: 'number', type: F }], outputs: [{ id: 'value', label: 'text', type: S }],
  config: z.object({ format: patternSchema('%s') }), effects: 'pure',
  doc: 'Turns a number into text. The format setting uses the same pattern as Format Text and defaults to %s, which writes the number as is.',
  evaluate: (i, _c, cfg) => ({ value: formatPattern(cfg.format, [i.x]) }),
};

const split: NodeDef = {
  kind: 'str.split', title: 'Split Text', category: 'Text', aliases: ['split', 'tokenize'], glyph: 'a|b',
  inputs: [{ id: 'text', label: 'text', type: S }, { id: 'sep', label: 'separator', type: S, optional: true, default: ',' }],
  outputs: [{ id: 'parts', label: 'parts', type: { k: 'array', of: S } }], effects: 'pure',
  doc: 'Cuts text at every separator and gives the pieces as a list. An empty separator cuts it into single characters. Empty text gives a list with one empty piece.',
  evaluate: (i) => ({ parts: String(i.text).split(String(i.sep ?? ',')) }),
};

const replace: NodeDef = {
  kind: 'str.replace', title: 'Replace Text', category: 'Text', aliases: ['replace', 'substitute', 'find and replace'], glyph: 'a>b',
  inputs: [{ id: 'text', label: 'text', type: S }, { id: 'find', label: 'find', type: S }, { id: 'with', label: 'replace with', type: S, optional: true, default: '' }],
  outputs: [{ id: 'value', label: 'text', type: S }], effects: 'pure',
  doc: 'Replaces every occurrence of the find text with the replacement. Matching is exact and case sensitive. An empty find text changes nothing.',
  evaluate: (i) => ({ value: String(i.find) === '' ? String(i.text) : String(i.text).split(String(i.find)).join(String(i.with ?? '')) }),
};

const simple = (kind: string, title: string, aliases: string[], glyph: string, doc: string, f: (s: string) => string): NodeDef => ({
  kind, title, category: 'Text', aliases, glyph, inputs: [{ id: 'text', label: 'text', type: S }],
  outputs: [{ id: 'value', label: 'text', type: S }], effects: 'pure', doc, evaluate: (i) => ({ value: f(String(i.text)) }),
});

const match: NodeDef<{ pattern: string }> = {
  kind: 'str.match', title: 'Match Pattern', category: 'Text', aliases: ['match', 'regex', 'regular expression', 'search'], glyph: '.*',
  inputs: [{ id: 'text', label: 'text', type: S }],
  outputs: [{ id: 'before', label: 'before', type: S }, { id: 'match', label: 'match', type: S }, { id: 'after', label: 'after', type: S }, { id: 'found', label: 'found', type: { k: 'bool' } }],
  config: z.object({ pattern: z.string().default('').superRefine((v, ctx) => {
    try {
      new RegExp(v);
    } catch (e) {
      ctx.addIssue({ code: 'custom', message: `Pattern is not a valid regular expression: ${(e as Error).message}` });
    }
  }) }),
  effects: 'pure',
  doc: 'Finds the first part of the text that fits a regular expression. It gives the text before the match, the match, and the text after it. When nothing fits, found is false and before holds the whole text.',
  evaluate: (i, _c, cfg) => {
    const text = String(i.text);
    const m = new RegExp(cfg.pattern).exec(text);
    if (!m) return { before: text, match: '', after: '', found: false };
    return { before: text.slice(0, m.index), match: m[0], after: text.slice(m.index + m[0].length), found: true };
  },
};

export function registerText(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [
    concat, length, format, parseNumber, fromNumber, split, replace,
    simple('str.upper', 'Uppercase', ['upper', 'uppercase', 'to upper'], 'AA', 'Changes every letter to upper case.', (s) => s.toUpperCase()),
    simple('str.lower', 'Lowercase', ['lower', 'lowercase', 'to lower'], 'aa', 'Changes every letter to lower case.', (s) => s.toLowerCase()),
    simple('str.trim', 'Trim Text', ['trim', 'strip', 'whitespace'], '[ ]', 'Removes spaces, tabs and line breaks from both ends of the text.', (s) => s.trim()),
    match,
  ];
  for (const d of defs) reg.register(d);
}

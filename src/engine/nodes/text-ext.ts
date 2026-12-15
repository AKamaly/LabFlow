// More text nodes. Positions and lengths count characters (code points), as Text Length does.
import { z } from 'zod';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { parsePattern } from './text';
import { checkTextLength, MAX_TEXT_LENGTH } from '../limits';

const S = { k: 'string' } as const;
const I = { k: 'i32' } as const;
const B = { k: 'bool' } as const;
const MAX_TEXT = MAX_TEXT_LENGTH;

const chars = (s: string): string[] => [...s];
const unitsBefore = (text: string, cp: number): number => chars(text).slice(0, cp).join('').length;

const search: NodeDef = {
  kind: 'str.search', title: 'Search Text', category: 'Text', aliases: ['search', 'find', 'index of', 'position'], glyph: 'a?b',
  inputs: [{ id: 'text', label: 'text', type: S }, { id: 'find', label: 'find', type: S }, { id: 'offset', label: 'start at', type: I, optional: true, default: 0 }],
  outputs: [{ id: 'index', label: 'index', type: I }, { id: 'found', label: 'found', type: B }], effects: 'pure',
  doc: 'Looks for the find text inside the text, starting at a position (default 0), and gives the position of the first match counting from 0. When there is no match the index is -1 and found is false. Matching is exact and case sensitive, and empty find text matches at the start position.',
  evaluate: (i) => {
    const text = String(i.text);
    const start = unitsBefore(text, Math.max(0, Math.trunc(Number(i.offset ?? 0))));
    const at = text.indexOf(String(i.find), start);
    return at < 0 ? { index: -1, found: false } : { index: chars(text.slice(0, at)).length, found: true };
  },
};

const substring: NodeDef = {
  kind: 'str.substring', title: 'Text Subset', category: 'Text', aliases: ['substring', 'slice', 'mid', 'left', 'right', 'string subset'], glyph: 'a[:]',
  inputs: [{ id: 'text', label: 'text', type: S }, { id: 'offset', label: 'start', type: I, optional: true, default: 0 },
    { id: 'length', label: 'length', type: I, optional: true }],
  outputs: [{ id: 'value', label: 'text', type: S }], effects: 'pure',
  doc: 'Takes part of a text: a run of characters from a start position counting from 0. A missing or negative length means up to the end. A length that reaches past the end is cut short, and a start past the end gives empty text.',
  evaluate: (i) => {
    const c = chars(String(i.text));
    const start = Math.max(0, Math.trunc(Number(i.offset ?? 0)));
    const len = i.length === undefined ? -1 : Math.trunc(Number(i.length));
    return { value: c.slice(start, len < 0 ? undefined : start + len).join('') };
  },
};

const onePoint = z.string().default(' ').refine((v) => chars(v).length === 1, { message: 'must be exactly one character' });

const pad: NodeDef<{ side: 'left' | 'right'; char: string }> = {
  kind: 'str.pad', title: 'Pad Text', category: 'Text', aliases: ['pad', 'left pad', 'right pad', 'zero pad', 'justify'], glyph: '[a ]',
  inputs: [{ id: 'text', label: 'text', type: S }, { id: 'width', label: 'width', type: I }],
  outputs: [{ id: 'value', label: 'text', type: S }],
  config: z.object({ side: z.enum(['left', 'right']).default('left'), char: onePoint }), effects: 'pure',
  doc: 'Adds a fill character to reach a width. The side setting says where the fill goes: left (so the text sits on the right, good for zero padding numbers) or right. The char setting is the fill and defaults to a space. Text that is already as wide or wider is left alone.',
  evaluate: (i, _c, cfg) => {
    const text = String(i.text);
    const need = Math.trunc(Number(i.width)) - chars(text).length;
    if (need <= 0) return { value: text };
    if (need > MAX_TEXT) throw new Error('Pad Text would make text too long.');
    const fill = cfg.char.repeat(need);
    return { value: cfg.side === 'left' ? fill + text : text + fill };
  },
};

const repeat: NodeDef = {
  kind: 'str.repeat', title: 'Repeat Text', category: 'Text', aliases: ['repeat', 'duplicate', 'times'], glyph: 'a*n',
  inputs: [{ id: 'text', label: 'text', type: S }, { id: 'count', label: 'count', type: I }], outputs: [{ id: 'value', label: 'text', type: S }], effects: 'pure',
  doc: 'Repeats a text a number of times. A count of 0 or less gives empty text. A result longer than 16,777,216 characters is an error.',
  evaluate: (i) => {
    const text = String(i.text);
    const n = Math.trunc(Number(i.count));
    if (n <= 0 || text === '') return { value: '' };
    if (text.length * n > MAX_TEXT) throw new Error(`Repeat Text would make text too long (the limit is ${MAX_TEXT.toLocaleString('en-US')} characters).`);
    return { value: text.repeat(n) };
  },
};

const charCode: NodeDef = {
  kind: 'str.charCode', title: 'Character Code', category: 'Text', aliases: ['char code', 'ascii', 'ord', 'unicode', 'code point'], glyph: 'a>#',
  inputs: [{ id: 'text', label: 'text', type: S }, { id: 'index', label: 'index', type: I, optional: true, default: 0 }],
  outputs: [{ id: 'code', label: 'code', type: I }], effects: 'pure',
  doc: 'Gives the Unicode code of one character, picked by position (default 0). A position outside the text gives -1. Plain letters give their ASCII codes, so A is 65.',
  evaluate: (i) => {
    const c = chars(String(i.text))[Math.trunc(Number(i.index ?? 0))];
    return { code: c === undefined ? -1 : c.codePointAt(0)! };
  },
};

const fromCharCode: NodeDef = {
  kind: 'str.fromCharCode', title: 'Code to Character', category: 'Text', aliases: ['from char code', 'chr', 'character', 'from ascii'], glyph: '#>a',
  inputs: [{ id: 'code', label: 'code', type: I }], outputs: [{ id: 'value', label: 'character', type: S }], effects: 'pure',
  doc: 'Turns a Unicode code into the one-character text. A code below 0, above 1,114,111, or in the surrogate range 55,296 to 57,343 is an error.',
  evaluate: (i) => {
    const n = Number(i.code);
    if (!Number.isInteger(n) || n < 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new Error(`${String(i.code)} is not a valid character code.`);
    return { value: String.fromCodePoint(n) };
  },
};

const replaceAll: NodeDef<{ pattern: string; replacement: string; flags: string }> = {
  kind: 'str.replaceAll', title: 'Replace Pattern', category: 'Text', aliases: ['regex replace', 'replace all', 'replace pattern', 'substitute'], glyph: '.*>',
  inputs: [{ id: 'text', label: 'text', type: S }], outputs: [{ id: 'value', label: 'text', type: S }],
  config: z.object({ pattern: z.string().default(''), replacement: z.string().default(''), flags: z.string().default('') }).superRefine((c, ctx) => {
    if (!/^[imsu]*$/.test(c.flags)) {
      ctx.addIssue({ code: 'custom', path: ['flags'], message: 'Flags can only be i, m, s and u' });
      return;
    }
    try {
      new RegExp(c.pattern, `${c.flags}g`);
    } catch (e) {
      ctx.addIssue({ code: 'custom', path: ['pattern'], message: `Pattern is not a valid regular expression: ${(e as Error).message}` });
    }
  }),
  effects: 'pure',
  doc: 'Replaces every part of the text that fits a regular expression. In the replacement, $1 and $2 stand for the groups the pattern captured, and $& for the whole match. The flags setting can hold i (ignore case), m (lines), s (dot matches line breaks) and u (Unicode).',
  evaluate: (i, _c, cfg) => ({ value: String(i.text).replace(new RegExp(cfg.pattern, `${cfg.flags}g`), cfg.replacement) }),
};

// ---- str.scan: the reverse of Format Text ----

const NUMBER_RE = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
type Conv = 'd' | 'i' | 'f' | 'e' | 's' | 'x';
const SCAN_TYPE = { d: I, i: I, f: { k: 'f64' }, e: { k: 'f64' }, s: S, x: { k: 'u32' } } as const;

function scanConversions(pattern: string): Conv[] {
  const p = parsePattern(pattern);
  return 'pieces' in p ? p.pieces.flatMap((x) => ('conv' in x ? [x.conv] : [])) : [];
}

function scanRegex(pattern: string): RegExp {
  const p = parsePattern(pattern);
  if (!('pieces' in p)) throw new Error(`Scan pattern has ${p.bad}, which is not supported`);
  const src = p.pieces.map((pc, n) => {
    if ('lit' in pc) return pc.lit.split(/(\s+)/).map((part) => (/^\s+$/.test(part) ? '\\s*' : escapeRe(part))).join('');
    switch (pc.conv) {
      case 'd':
      case 'i':
        return '([+-]?\\d+)';
      case 'f':
      case 'e':
        return `(${NUMBER_RE})`;
      case 'x':
        return '((?:0[xX])?[0-9a-fA-F]+)';
      default: {
        const next = p.pieces[n + 1];
        return !next || ('lit' in next && /^\s/.test(next.lit)) ? '(\\S+)' : '(.+?)';
      }
    }
  }).join('');
  return new RegExp(src, 's');
}

const scan: NodeDef<{ pattern: string }> = {
  kind: 'str.scan', title: 'Scan Text', category: 'Text', aliases: ['scan', 'sscanf', 'scan from string', 'parse pattern', 'extract'], glyph: '%>',
  inputs: [{ id: 'text', label: 'text', type: S }],
  outputs: (c): PortDef[] => [
    ...scanConversions(c.pattern).map((cv, n): PortDef => ({ id: `out${n}`, label: `value ${n + 1}`, type: SCAN_TYPE[cv] })),
    { id: 'ok', label: 'matched', type: B },
  ],
  config: z.object({
    pattern: z.string().default('%f').superRefine((v, ctx) => {
      const p = parsePattern(v);
      if ('bad' in p) ctx.addIssue({ code: 'custom', message: `Scan pattern has ${p.bad}, which is not supported` });
    }),
  }),
  effects: 'pure',
  doc: 'Reads values out of text with a pattern, the reverse of Format Text. In the pattern, %d and %i read whole numbers, %f and %e read numbers (including forms like +3.30E+00), %x reads hexadecimal, %s reads a word, and %% is a percent sign. Spaces match any run of spaces, and other characters must match exactly. It finds the first place in the text where the whole pattern fits and gives one typed output per % in the pattern. When nothing fits, or a whole number is too big for its type, every output is 0 or empty and matched is false.',
  evaluate: (i, _c, cfg) => {
    const convs = scanConversions(cfg.pattern);
    const blank: Record<string, unknown> = Object.fromEntries(convs.map((cv, n) => [`out${n}`, cv === 's' ? '' : 0]));
    const m = scanRegex(cfg.pattern).exec(String(i.text));
    if (!m) return { ...blank, ok: false };
    const out: Record<string, unknown> = {};
    for (let n = 0; n < convs.length; n++) {
      const raw = m[n + 1];
      let v: string | number;
      switch (convs[n]) {
        case 's': v = raw; break;
        case 'x': v = parseInt(raw.replace(/^0x/i, ''), 16); if (v > 0xffffffff) return { ...blank, ok: false }; break;
        case 'd':
        case 'i': v = Number(raw); if (v < -(2 ** 31) || v > 2 ** 31 - 1) return { ...blank, ok: false }; break;
        default: v = Number(raw);
      }
      out[`out${n}`] = v;
    }
    return { ...out, ok: true };
  },
};

const lines: NodeDef = {
  kind: 'str.lines', title: 'Split Lines', category: 'Text', aliases: ['lines', 'split lines', 'split by line', 'newline'], glyph: 'a/n',
  inputs: [{ id: 'text', label: 'text', type: S }], outputs: [{ id: 'lines', label: 'lines', type: { k: 'array', of: S } }], effects: 'pure',
  doc: 'Cuts text into lines at each line break (\\n, \\r\\n or \\r). One final line break at the very end is ignored, so "a\\nb\\n" gives two lines. Empty text gives an empty list.',
  evaluate: (i) => {
    const text = String(i.text);
    if (text === '') return { lines: [] };
    const parts = text.split(/\r\n|\r|\n/);
    if (parts[parts.length - 1] === '') parts.pop();
    return { lines: parts };
  },
};

const join: NodeDef = {
  kind: 'str.join', title: 'Join List', category: 'Text', aliases: ['join', 'implode', 'join list', 'concatenate list'], glyph: 'a,b>',
  inputs: [{ id: 'parts', label: 'parts', type: { arrayOf: S } }, { id: 'sep', label: 'separator', type: S, optional: true, default: '' }],
  outputs: [{ id: 'value', label: 'text', type: S }], effects: 'pure',
  doc: 'Joins a list of text pieces into one text with a separator between them. The separator defaults to nothing. An empty list gives empty text.',
  evaluate: (i) => {
    const parts = (i.parts as unknown[]).map(String);
    const sep = String(i.sep ?? '');
    checkTextLength(parts.reduce((n, p) => n + p.length, 0) + sep.length * Math.max(0, parts.length - 1), 'Join List');
    return { value: parts.join(sep) };
  },
};

const test = (kind: string, title: string, aliases: string[], glyph: string, doc: string, f: (t: string, find: string) => boolean): NodeDef<{ ignoreCase: boolean }> => ({
  kind, title, category: 'Text', aliases, glyph,
  inputs: [{ id: 'text', label: 'text', type: S }, { id: 'find', label: 'find', type: S }], outputs: [{ id: 'value', label: 'result', type: B }],
  config: z.object({ ignoreCase: z.boolean().default(false) }), effects: 'pure',
  doc: `${doc} The ignoreCase setting makes the comparison ignore upper and lower case. Empty find text always gives true.`,
  evaluate: (i, _c, cfg) => {
    const [t, f2] = [String(i.text), String(i.find)];
    return { value: cfg.ignoreCase ? f(t.toLowerCase(), f2.toLowerCase()) : f(t, f2) };
  },
});

export function registerTextExt(reg: NodeRegistry): void {
  const defs: NodeDef<any>[] = [
    search, substring, pad, repeat, charCode, fromCharCode, replaceAll, scan, lines, join,
    test('str.startsWith', 'Starts With', ['starts with', 'begins with', 'prefix'], 'a..', 'Tells whether the text begins with the find text.', (t, f) => t.startsWith(f)),
    test('str.endsWith', 'Ends With', ['ends with', 'suffix'], '..a', 'Tells whether the text ends with the find text.', (t, f) => t.endsWith(f)),
    test('str.contains', 'Contains', ['contains', 'includes', 'has'], '.a.', 'Tells whether the find text appears anywhere in the text.', (t, f) => t.includes(f)),
  ];
  for (const d of defs) reg.register(d);
}

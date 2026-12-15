// Formula lexer. Our own; the formula language is never passed to eval or Function.
export type TokenKind = 'num' | 'name' | 'op' | 'sep' | 'eof';
export interface Token { kind: TokenKind; text: string; pos: number }

export class FormulaError extends Error {
  constructor(message: string, readonly pos: number) {
    super(message);
    this.name = 'FormulaError';
  }
}

/** "line 2, column 5" for a character offset in `text` (both counted from 1). */
export function lineCol(text: string, pos: number): string {
  let line = 1;
  let start = 0;
  for (let i = 0; i < pos && i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      start = i + 1;
    }
  }
  return `line ${line}, column ${pos - start + 1}`;
}

const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
const TWO = ['<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/='];
const ONE = '+-*/^%()<>=,[]{}!';

/**
 * Splits formula text into tokens. Statement separators (`;` and line breaks) become `sep` tokens. Comments
 * run from // to the end of the line, or from /* to the next * followed by /.
 */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t') {
      i++;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new FormulaError(`A comment that starts at ${lineCol(text, i)} is never closed with */`, i);
      for (let k = i; k < end; k++) if (text[k] === '\n') out.push({ kind: 'sep', text: '\n', pos: k });
      i = end + 2;
    } else if (c === ';' || c === '\n' || c === '\r') {
      out.push({ kind: 'sep', text: c === ';' ? ';' : '\n', pos: i });
      i++;
    } else {
      const rest = text.slice(i);
      const num = NUMBER.exec(rest);
      const name = NAME.exec(rest);
      if (num) {
        out.push({ kind: 'num', text: num[0], pos: i });
        i += num[0].length;
      } else if (name) {
        out.push({ kind: 'name', text: name[0], pos: i });
        i += name[0].length;
      } else if (TWO.includes(rest.slice(0, 2))) {
        out.push({ kind: 'op', text: rest.slice(0, 2), pos: i });
        i += 2;
      } else if (ONE.includes(c)) {
        out.push({ kind: 'op', text: c, pos: i });
        i++;
      } else {
        throw new FormulaError(`Unexpected character "${c}" at ${lineCol(text, i)}`, i);
      }
    }
  }
  out.push({ kind: 'eof', text: '', pos: text.length });
  return out;
}

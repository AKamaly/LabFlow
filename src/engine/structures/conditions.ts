// Conditions for the conditional disable structure: a tiny expression language on project symbols.
//
//   expr    := or
//   or      := and ('||' and)*
//   and     := unary ('&&' unary)*
//   unary   := '!' unary | '(' expr ')' | compare
//   compare := operand (('==' | '!=') operand)?      a lone operand is true when it is true, a non-zero number
//   operand := SYMBOL | "text" | 'text' | number | true | false     or non-empty text
//
// A symbol the project does not define has no value: it is not equal to anything, and alone it is false.
import type { Symbols } from './api';

type Value = string | number | boolean | undefined;
type Tok = { t: 'op'; v: string } | { t: 'str'; v: string } | { t: 'num'; v: number } | { t: 'id'; v: string };

function tokens(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '&&' || two === '||') {
      out.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if (c === '!' || c === '(' || c === ')') {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new Error(`the text starting at "${src.slice(i)}" has no closing quote`);
      out.push({ t: 'str', v: src.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (id) {
      out.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    throw new Error(`"${c}" is not allowed here`);
  }
  return out;
}

const truthy = (v: Value): boolean => v === true || (typeof v === 'number' && v !== 0) || (typeof v === 'string' && v !== '' && v !== 'false');

function equal(a: Value, b: Value): boolean {
  if (a === undefined || b === undefined) return false;
  if (typeof a === typeof b) return a === b;
  return String(a) === String(b);   // DEBUG == "true" and DEBUG == true mean the same
}

/** Evaluates `src` against `symbols`. Throws a plain message when the text is not a valid condition. */
export function evalCondition(src: string, symbols: Symbols): boolean {
  const toks = tokens(src);
  if (!toks.length) throw new Error('the condition is empty');
  let p = 0;
  const peek = (v: string) => toks[p]?.t === 'op' && toks[p].v === v;
  const operand = (): Value => {
    const t = toks[p++];
    if (!t) throw new Error('the condition ends too early');
    if (t.t === 'str' || t.t === 'num') return t.v;
    if (t.t === 'id') {
      if (t.v === 'true') return true;
      if (t.v === 'false') return false;
      return Object.prototype.hasOwnProperty.call(symbols, t.v) ? symbols[t.v] : undefined;
    }
    throw new Error(`"${t.v}" is not expected here`);
  };
  const compare = (): boolean => {
    const a = operand();
    if (peek('==') || peek('!=')) {
      const op = toks[p++].v;
      const b = operand();
      return op === '==' ? equal(a, b) : !equal(a, b);
    }
    return truthy(a);
  };
  const unary = (): boolean => {
    if (peek('!')) {
      p++;
      return !unary();
    }
    if (peek('(')) {
      p++;
      const v = or();
      if (!peek(')')) throw new Error('a "(" has no matching ")"');
      p++;
      return v;
    }
    return compare();
  };
  const and = (): boolean => {
    let v = unary();
    while (peek('&&')) {
      p++;
      v = unary() && v;
    }
    return v;
  };
  const or = (): boolean => {
    let v = and();
    while (peek('||')) {
      p++;
      v = and() || v;
    }
    return v;
  };
  const v = or();
  if (p < toks.length) throw new Error(`"${(toks[p] as { v: unknown }).v}" is not expected here`);
  return v;
}

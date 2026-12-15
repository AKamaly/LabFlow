// Recursive-descent parser for the formula language. A program is a list of statements separated by ";" or
// line breaks. Statements:
//   name = expr      name[i] = expr      name[i][j] = expr      (also +=, -=, *=, /=, and name++ / name--)
//   if (expr) stmt [else stmt]           while (expr) stmt      do stmt while (expr)
//   for (init; cond; step) stmt          break    continue      { stmt ... }
//   local name, name                     (names that are working variables, not outputs)
// Expressions:
//   or         = and { "||" and }
//   and        = comparison { "&&" comparison }
//   comparison = sum [ ("<" | "<=" | ">" | ">=" | "==" | "!=") sum ]
//   sum        = product { ("+" | "-") product }
//   product    = unary { ("*" | "/" | "%") unary }
//   unary      = ("-" | "+" | "!") unary | power
//   power      = postfix [ "^" unary ]       (right associative; binds tighter than unary minus on its left)
//   postfix    = primary { "[" expr { "," expr } "]" }
//   primary    = number | name | name "(" [ expr { "," expr } ] ")" | "(" expr ")" | "[" [ expr { "," expr } ] "]"
// The function if(c, a, b) stays available inside expressions.
import { CONSTANTS, FUNCTIONS, LIST_FUNCTIONS } from './funcs';
import { FormulaError, lineCol, tokenize, type Token } from './lexer';

export type Expr =
  | { t: 'num'; v: number; pos?: number }
  | { t: 'var'; name: string; pos: number }
  | { t: 'neg'; x: Expr }
  | { t: 'not'; x: Expr }
  | { t: 'bin'; op: string; l: Expr; r: Expr; pos: number }
  | { t: 'call'; name: string; args: Expr[]; pos: number }
  | { t: 'index'; base: Expr; idx: Expr[]; pos: number }
  | { t: 'list'; items: Expr[]; pos: number };

export type AssignOp = '=' | '+=' | '-=' | '*=' | '/=';
export type Stmt =
  | { t: 'assign'; name: string; idx: Expr[]; op: AssignOp; expr: Expr; pos: number }
  | { t: 'if'; cond: Expr; then: Stmt[]; else?: Stmt[]; pos: number }
  | { t: 'while'; cond: Expr; body: Stmt[]; pos: number }
  | { t: 'do'; body: Stmt[]; cond: Expr; pos: number }
  | { t: 'for'; init?: Stmt; cond?: Expr; step?: Stmt; body: Stmt[]; pos: number }
  | { t: 'break' | 'continue'; pos: number }
  | { t: 'local'; names: string[]; pos: number };
export interface Program { statements: Stmt[]; text: string }

const MAX_DEPTH = 100;
const MAX_TEXT = 20000;
const COMPARE = new Set(['<', '<=', '>', '>=', '==', '!=']);
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=']);
/** Words with a meaning of their own; they cannot name a variable. */
export const KEYWORDS: ReadonlySet<string> = new Set(['if', 'else', 'while', 'do', 'for', 'break', 'continue', 'local']);

export function parseProgram(text: string): Program {
  if (text.length > MAX_TEXT) throw new FormulaError(`Formula is longer than ${MAX_TEXT} characters`, 0);
  const toks = tokenize(text);
  let p = 0;
  let depth = 0;
  let loops = 0;
  const peek = (k = 0): Token => toks[Math.min(p + k, toks.length - 1)];
  const isOp = (s: string, k = 0) => peek(k).kind === 'op' && peek(k).text === s;
  const isWord = (s: string) => peek().kind === 'name' && peek().text === s;
  const fail = (msg: string, t: Token = peek()): never => {
    throw new FormulaError(`${msg} (${lineCol(text, t.pos)})`, t.pos);
  };
  const expectOp = (s: string, what: string) => {
    if (!isOp(s)) fail(`Expected "${s}" ${what}${peek().kind === 'eof' ? ', found the end of the formula' : `, found "${peek().text || 'a line break'}"`}`);
    p++;
  };
  const nest = <T>(fn: () => T): T => {
    if (++depth > MAX_DEPTH) fail('Expression is nested too deeply');
    try {
      return fn();
    } finally {
      depth--;
    }
  };
  const skipNewlines = () => {
    while (peek().kind === 'sep' && peek().text === '\n') p++;
  };
  const skipSeps = () => {
    while (peek().kind === 'sep') p++;
  };
  const describe = (t: Token) => (t.kind === 'eof' ? 'the end of the formula' : t.kind === 'sep' ? 'the end of the statement' : `"${t.text}"`);

  // ---- expressions ----
  const expr = (): Expr => or();
  const or = (): Expr => {
    let l = and();
    while (isOp('||')) {
      const pos = toks[p++].pos;
      l = { t: 'bin', op: '||', l, r: and(), pos };
    }
    return l;
  };
  const and = (): Expr => {
    let l = comparison();
    while (isOp('&&')) {
      const pos = toks[p++].pos;
      l = { t: 'bin', op: '&&', l, r: comparison(), pos };
    }
    return l;
  };
  const comparison = (): Expr => {
    const l = sum();
    if (peek().kind === 'op' && COMPARE.has(peek().text)) {
      const { text: op, pos } = toks[p++];
      return { t: 'bin', op, l, r: sum(), pos };
    }
    return l;
  };
  const sum = (): Expr => {
    let l = product();
    while (isOp('+') || isOp('-')) {
      const { text: op, pos } = toks[p++];
      l = { t: 'bin', op, l, r: product(), pos };
    }
    return l;
  };
  const product = (): Expr => {
    let l = unary();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const { text: op, pos } = toks[p++];
      l = { t: 'bin', op, l, r: unary(), pos };
    }
    return l;
  };
  const unary = (): Expr => nest(() => {
    if (isOp('-')) {
      p++;
      return { t: 'neg', x: unary() };
    }
    if (isOp('+')) {
      p++;
      return unary();
    }
    if (isOp('!')) {
      p++;
      return { t: 'not', x: unary() };
    }
    return power();
  });
  const power = (): Expr => {
    const base = postfix();
    if (isOp('^')) {
      const pos = toks[p++].pos;
      return { t: 'bin', op: '^', l: base, r: unary(), pos };
    }
    return base;
  };
  const indices = (): Expr[] => {
    const idx: Expr[] = [];
    while (isOp('[')) {
      p++;
      idx.push(nest(expr));
      while (isOp(',')) {
        p++;
        idx.push(nest(expr));
      }
      expectOp(']', 'to close the index');
    }
    return idx;
  };
  const postfix = (): Expr => {
    const start = peek();
    const base = primary();
    if (!isOp('[')) return base;
    const idx = indices();
    if (idx.length > 2) fail('A formula list has at most two indices, as in m[row][column]', start);
    return { t: 'index', base, idx, pos: start.pos };
  };
  const args = (): Expr[] => {
    const out: Expr[] = [];
    if (!isOp(')')) {
      out.push(nest(expr));
      while (isOp(',')) {
        p++;
        out.push(nest(expr));
      }
    }
    if (!isOp(')')) fail(`Expected ")" to close the call, found ${describe(peek())}`);
    p++;
    return out;
  };
  const primary = (): Expr => {
    const t = peek();
    if (t.kind === 'num') {
      p++;
      return { t: 'num', v: Number(t.text), pos: t.pos };
    }
    if (t.kind === 'name') {
      if (KEYWORDS.has(t.text) && t.text !== 'if') fail(`"${t.text}" is a keyword and cannot be used in an expression`, t);
      p++;
      if (isOp('(')) {
        const fn = FUNCTIONS.get(t.text);
        const lf = LIST_FUNCTIONS.get(t.text);
        if (!fn && !lf && t.text !== 'if') fail(`Unknown function ${t.text}`, t);
        p++;
        const a = args();
        const plural = (n: number) => `${n} argument${n === 1 ? '' : 's'}`;
        const spec = fn ?? lf;
        if (t.text === 'if') {
          if (a.length !== 3) fail(`if takes 3 arguments, got ${a.length}`, t);
        } else if (a.length < spec!.min || a.length > spec!.max) {
          const want = spec!.max === Infinity ? `at least ${plural(spec!.min)}` : spec!.min === spec!.max ? plural(spec!.min) : `${spec!.min} or ${plural(spec!.max)}`;
          fail(`${t.text} takes ${want}, got ${a.length}`, t);
        }
        return { t: 'call', name: t.text, args: a, pos: t.pos };
      }
      return { t: 'var', name: t.text, pos: t.pos };
    }
    if (isOp('(')) {
      p++;
      const e = nest(expr);
      if (!isOp(')')) fail(`Expected ")", found ${describe(peek())}`);
      p++;
      return e;
    }
    if (isOp('[')) {
      p++;
      const items: Expr[] = [];
      if (!isOp(']')) {
        items.push(nest(expr));
        while (isOp(',')) {
          p++;
          items.push(nest(expr));
        }
      }
      expectOp(']', 'to close the list');
      return { t: 'list', items, pos: t.pos };
    }
    return fail(t.kind === 'eof' || t.kind === 'sep' ? 'Expected a value, found the end of the statement' : `Expected a value, found "${t.text}"`);
  };

  // ---- statements ----
  const checkName = (t: Token) => {
    if (CONSTANTS.has(t.text)) fail(`${t.text} is a constant and cannot be assigned`, t);
    if (KEYWORDS.has(t.text)) fail(`"${t.text}" is a keyword and cannot be a variable name`, t);
  };

  /** An assignment or an increment (the simple statements, also used in a for header). */
  const simple = (): Stmt => {
    const first = peek();
    if (first.kind !== 'name' || (FUNCTIONS.has(first.text) && isOp('(', 1))) {
      return fail('Each statement must be an assignment like y = a + b, or an if, for or while statement', first);
    }
    if (!isOp('=', 1) && !isOp('[', 1) && !(peek(1).kind === 'op' && ASSIGN.has(peek(1).text)) && !isOp('+', 1) && !isOp('-', 1)) {
      return fail('Each statement must be an assignment like y = a + b, or an if, for or while statement', first);
    }
    checkName(first);
    p++;
    const idx = indices();
    if (idx.length > 2) fail('A formula list has at most two indices, as in m[row][column]', first);
    const opTok = peek();
    if ((isOp('+') && isOp('+', 1)) || (isOp('-') && isOp('-', 1))) {
      p += 2;
      return { t: 'assign', name: first.text, idx, op: opTok.text === '+' ? '+=' : '-=', expr: { t: 'num', v: 1 }, pos: first.pos };
    }
    if (opTok.kind !== 'op' || !ASSIGN.has(opTok.text)) return fail(`Expected "=" after ${first.text}${idx.length ? '[...]' : ''}, found ${describe(opTok)}`, opTok);
    p++;
    return { t: 'assign', name: first.text, idx, op: opTok.text as AssignOp, expr: expr(), pos: first.pos };
  };

  const condition = (word: string): Expr => {
    expectOp('(', `after ${word}`);
    const c = nest(expr);
    if (!isOp(')')) fail(`Expected ")" to close the ${word} condition, found ${describe(peek())}`);
    p++;
    return c;
  };

  /** The body of if, else, while, do and for: one statement or a { } block, on the same line or the next. */
  const body = (): Stmt[] => {
    skipNewlines();
    if (peek().kind === 'eof' || peek().kind === 'sep' || isOp('}')) fail(`Expected a statement, found ${describe(peek())}`);
    return [nest(statement)];
  };

  const block = (): Stmt[] => {
    const open = toks[p++];
    const out = list(true);
    if (!isOp('}')) fail(`Expected "}" to close the block that starts at ${lineCol(text, open.pos)}`);
    p++;
    return out;
  };

  /** A compound statement (if, loops, blocks) needs no separator after it; a simple one does. */
  let compound = false;
  const statement = (): Stmt => {
    const t = peek();
    compound = false;
    if (isOp('{')) {
      const stmts = block();
      compound = true;
      return { t: 'if', cond: { t: 'num', v: 1 }, then: stmts, pos: t.pos };   // a block is an if that always runs
    }
    if (t.kind === 'name') {
      switch (t.text) {
        case 'if': {
          p++;
          const cond = condition('if');
          const then = body();
          const save = p;
          skipSeps();
          let els: Stmt[] | undefined;
          if (isWord('else')) {
            p++;
            els = body();
          } else p = save;
          compound = true;
          return { t: 'if', cond, then, else: els, pos: t.pos };
        }
        case 'else':
          return fail('else needs an if before it', t);
        case 'while': {
          p++;
          const cond = condition('while');
          loops++;
          const b = body();
          loops--;
          compound = true;
          return { t: 'while', cond, body: b, pos: t.pos };
        }
        case 'do': {
          p++;
          loops++;
          const b = body();
          loops--;
          skipSeps();
          if (!isWord('while')) fail(`Expected while after the do body, found ${describe(peek())}`);
          p++;
          const cond = condition('while');
          compound = false;
          return { t: 'do', body: b, cond, pos: t.pos };
        }
        case 'for': {
          p++;
          expectOp('(', 'after for');
          const semi = (what: string) => {
            if (!(peek().kind === 'sep' && peek().text === ';')) fail(`Expected ";" ${what} in the for header, found ${describe(peek())}`);
            p++;
          };
          const init = peek().kind === 'sep' ? undefined : simple();
          semi('after the start');
          const cond = peek().kind === 'sep' ? undefined : nest(expr);
          semi('after the condition');
          const step = isOp(')') ? undefined : simple();
          if (!isOp(')')) fail(`Expected ")" to close the for header, found ${describe(peek())}`);
          p++;
          loops++;
          const b = body();
          loops--;
          compound = true;
          return { t: 'for', init, cond, step, body: b, pos: t.pos };
        }
        case 'break':
        case 'continue':
          if (!loops) fail(`${t.text} is only allowed inside a for, while or do loop`, t);
          p++;
          return { t: t.text, pos: t.pos };
        case 'local': {
          p++;
          const names: string[] = [];
          do {
            if (names.length) p++;
            const n = peek();
            if (n.kind !== 'name') fail(`Expected a variable name after local, found ${describe(n)}`);
            checkName(n);
            names.push(n.text);
            p++;
          } while (isOp(','));
          return { t: 'local', names, pos: t.pos };
        }
      }
    }
    return simple();
  };

  /** Statements up to the end of the text (top) or a closing brace (inside a block). */
  function list(inBlock: boolean): Stmt[] {
    const out: Stmt[] = [];
    skipSeps();
    while (peek().kind !== 'eof' && !(inBlock && isOp('}'))) {
      out.push(nest(statement));
      const next = peek();
      const ends = next.kind === 'eof' || next.kind === 'sep' || (inBlock && isOp('}')) || (next.kind === 'name' && next.text === 'else');
      if (!compound && !ends) fail(`Unexpected ${describe(next)}; put a ";" or a line break between statements`);
      if (next.kind === 'name' && next.text === 'else') fail('else needs an if before it', next);
      skipSeps();
    }
    return out;
  }

  const statements = list(false);
  if (!statements.length) throw new FormulaError('Formula is empty', 0);
  return { statements, text };
}

// Formula evaluation: a tree walk over numbers and lists (1D and 2D). No eval, no Function, no property
// lookup by name. Lists are copied when a whole list is assigned, so writing an element never changes an input.
import { CONSTANTS, FUNCTIONS, LIST_FUNCTIONS, floorMod } from './funcs';
import { FormulaError, lineCol } from './lexer';
import { parseProgram, type Expr, type Program, type Stmt } from './parser';

export { FormulaError };
export type { Program };
export const parseFormula = parseProgram;

/** A formula value: a number, a list of numbers or a 2D list (rows). */
export type Value = number | number[] | number[][];
type Env = Map<string, Value>;

/** Loop iterations allowed in one evaluation, so a loop that never ends reports an error instead of hanging. */
export const MAX_ITERATIONS = 10_000_000;

class Jump {
  constructor(readonly kind: 'break' | 'continue') {}
}

const copy = (v: Value): Value => (Array.isArray(v) ? (v as unknown[]).map((x) => (Array.isArray(x) ? [...x] : x)) as Value : v);
const kindOf = (v: Value): string => (!Array.isArray(v) ? 'a number' : v.length && Array.isArray(v[0]) ? 'a 2D list' : 'a list');

function exprText(e: Expr): string {
  switch (e.t) {
    case 'var': return e.name;
    case 'index': return `${exprText(e.base)}[...]`;
    case 'call': return `${e.name}(...)`;
    default: return 'a value';
  }
}

class Machine {
  private steps = 0;
  constructor(private readonly text: string) {}

  err(msg: string, pos: number): never {
    throw new FormulaError(`${msg} (${lineCol(this.text, pos)})`, pos);
  }

  private posOf(e: Expr): number {
    return 'pos' in e ? (e.pos ?? 0) : 0;
  }

  num(e: Expr, env: Env): number {
    const v = this.value(e, env);
    if (Array.isArray(v)) this.err(`${exprText(e)} is ${kindOf(v)} here, but a number is needed. Use an index such as ${exprText(e)}[i]`, this.posOf(e));
    return v as number;
  }

  private index(i: Expr, env: Env, len: number, what: string): number {
    const k = this.num(i, env);
    if (!Number.isInteger(k)) this.err(`The index ${k} into ${what} is not a whole number`, this.posOf(i));
    if (k < 0 || k >= len) this.err(`The index ${k} is outside ${what} (length ${len}, so 0 to ${len - 1})`, this.posOf(i));
    return k;
  }

  value(e: Expr, env: Env): Value {
    switch (e.t) {
      case 'num':
        return e.v;
      case 'var': {
        const v = env.get(e.name);
        if (v !== undefined) return v;
        const c = CONSTANTS.get(e.name);
        if (c !== undefined) return c;
        return this.err(`Variable ${e.name} has no value`, e.pos);
      }
      case 'neg':
        return -this.num(e.x, env);
      case 'not':
        return this.num(e.x, env) === 0 ? 1 : 0;
      case 'bin': {
        if (e.op === '&&') return this.num(e.l, env) !== 0 && this.num(e.r, env) !== 0 ? 1 : 0;
        if (e.op === '||') return this.num(e.l, env) !== 0 || this.num(e.r, env) !== 0 ? 1 : 0;
        const a = this.num(e.l, env);
        const b = this.num(e.r, env);
        switch (e.op) {
          case '+': return a + b;
          case '-': return a - b;
          case '*': return a * b;
          case '/': return a / b;
          case '^': return Math.pow(a, b);
          case '%': return floorMod(a, b);
          case '<': return a < b ? 1 : 0;
          case '<=': return a <= b ? 1 : 0;
          case '>': return a > b ? 1 : 0;
          case '>=': return a >= b ? 1 : 0;
          case '==': return a === b ? 1 : 0;
          default: return a !== b ? 1 : 0;
        }
      }
      case 'index': {
        let v = this.value(e.base, env);
        for (const i of e.idx) {
          if (!Array.isArray(v)) this.err(`${exprText(e.base)} is a number and has no elements to index`, e.pos);
          const arr = v as Value[];
          v = arr[this.index(i, env, arr.length, exprText(e.base))];
        }
        return Array.isArray(v) ? copy(v) : v;
      }
      case 'list': {
        const items = e.items.map((x) => this.value(x, env));
        if (items.every((x) => !Array.isArray(x))) return items as number[];
        if (items.every((x) => Array.isArray(x) && !(x as unknown[]).some(Array.isArray))) return items as number[][];
        return this.err('A list literal holds numbers, or lists of numbers for a 2D list', e.pos);
      }
      case 'call':
        return this.call(e, env);
    }
  }

  private list(e: Expr, env: Env, who: string): number[] | number[][] {
    const v = this.value(e, env);
    if (!Array.isArray(v)) this.err(`${who} needs a list, but ${exprText(e)} is a number`, this.posOf(e));
    return v as number[] | number[][];
  }

  private call(e: Extract<Expr, { t: 'call' }>, env: Env): Value {
    if (e.name === 'if') return this.num(e.args[0], env) !== 0 ? this.value(e.args[1], env) : this.value(e.args[2], env);
    if (LIST_FUNCTIONS.has(e.name)) {
      switch (e.name) {
        case 'len':
          return this.list(e.args[0], env, 'len').length;
        case 'rows':
          return this.list(e.args[0], env, 'rows').length;
        case 'cols': {
          const m = this.list(e.args[0], env, 'cols');
          return m.length && Array.isArray(m[0]) ? (m[0] as number[]).length : 0;
        }
        case 'sum':
        case 'mean': {
          const flat = (this.list(e.args[0], env, e.name) as unknown[]).flat() as number[];
          const s = flat.reduce((a, b) => a + b, 0);
          return e.name === 'sum' ? s : flat.length ? s / flat.length : NaN;
        }
        default: {   // zeros
          const n = this.num(e.args[0], env);
          const size = (x: number, at: Expr) => {
            if (!Number.isInteger(x) || x < 0 || x > 16_000_000) this.err(`zeros needs a whole number of elements from 0 to 16000000, got ${x}`, this.posOf(at));
            return x;
          };
          if (e.args.length === 1) return new Array<number>(size(n, e.args[0])).fill(0);
          const c = this.num(e.args[1], env);
          size(n * c, e.args[1]);
          return Array.from({ length: size(n, e.args[0]) }, () => new Array<number>(size(c, e.args[1])).fill(0));
        }
      }
    }
    if ((e.name === 'min' || e.name === 'max') && e.args.length === 1) {
      const v = this.value(e.args[0], env);
      if (Array.isArray(v)) {
        const flat = (v as unknown[]).flat() as number[];
        return e.name === 'min' ? Math.min(...flat) : Math.max(...flat);
      }
      return v;
    }
    return FUNCTIONS.get(e.name)!.fn(...e.args.map((a) => this.num(a, env)));
  }

  private assign(s: Extract<Stmt, { t: 'assign' }>, env: Env): void {
    const rhs = this.value(s.expr, env);
    const combine = (old: Value | undefined, what: string): Value => {
      if (s.op === '=') return Array.isArray(rhs) ? copy(rhs) : rhs;
      if (old === undefined) return this.err(`Variable ${what} has no value`, s.pos);
      if (Array.isArray(old) || Array.isArray(rhs)) return this.err(`${s.op} works on numbers, but ${Array.isArray(old) ? what : exprText(s.expr)} is a list`, s.pos);
      const a = old as number;
      const b = rhs as number;
      return s.op === '+=' ? a + b : s.op === '-=' ? a - b : s.op === '*=' ? a * b : a / b;
    };
    if (!s.idx.length) {
      env.set(s.name, combine(env.get(s.name), s.name));
      return;
    }
    // Element writes. A name with no value yet starts as an empty list; writing just past the end appends.
    let target = env.get(s.name);
    if (target === undefined) {
      target = [];
      env.set(s.name, target);
    }
    if (!Array.isArray(target)) this.err(`${s.name} is a number and has no elements to set`, s.pos);
    const slot = (arr: Value[], i: Expr, what: string): number => {
      const k = this.num(i, env);
      if (!Number.isInteger(k)) this.err(`The index ${k} into ${what} is not a whole number`, this.posOf(i));
      if (k < 0 || k > arr.length) this.err(`The index ${k} is outside ${what} (length ${arr.length}; writing at ${arr.length} adds an element)`, this.posOf(i));
      return k;
    };
    let arr = target as Value[];
    for (let d = 0; d < s.idx.length - 1; d++) {
      const k = slot(arr, s.idx[d], s.name);
      if (k === arr.length) arr.push([]);
      if (!Array.isArray(arr[k])) this.err(`${s.name}[${k}] is a number and has no elements to set`, s.pos);
      arr = arr[k] as Value[];
    }
    const k = slot(arr, s.idx[s.idx.length - 1], s.name);
    arr[k] = combine(arr[k], `${s.name}[${k}]`) as never;
  }

  private tick(pos: number): void {
    if (++this.steps > MAX_ITERATIONS) this.err(`A loop ran more than ${MAX_ITERATIONS} times; check its condition`, pos);
  }

  run(list: Stmt[], env: Env): void {
    for (const s of list) this.exec(s, env);
  }

  private loopBody(body: Stmt[], env: Env): 'break' | 'next' {
    try {
      this.run(body, env);
    } catch (j) {
      if (j instanceof Jump) return j.kind === 'break' ? 'break' : 'next';
      throw j;
    }
    return 'next';
  }

  exec(s: Stmt, env: Env): void {
    switch (s.t) {
      case 'assign':
        return this.assign(s, env);
      case 'if':
        if (this.num(s.cond, env) !== 0) this.run(s.then, env);
        else if (s.else) this.run(s.else, env);
        return;
      case 'while':
        while (this.num(s.cond, env) !== 0) {
          this.tick(s.pos);
          if (this.loopBody(s.body, env) === 'break') break;
        }
        return;
      case 'do':
        do {
          this.tick(s.pos);
          if (this.loopBody(s.body, env) === 'break') break;
        } while (this.num(s.cond, env) !== 0);
        return;
      case 'for':
        if (s.init) this.exec(s.init, env);
        while (!s.cond || this.num(s.cond, env) !== 0) {
          this.tick(s.pos);
          if (this.loopBody(s.body, env) === 'break') break;
          if (s.step) this.exec(s.step, env);
        }
        return;
      case 'break':
      case 'continue':
        throw new Jump(s.t);
      case 'local':
        return;
    }
  }
}

/**
 * Runs a program. Returns every output variable (see analyze). An output a run never assigned (a branch that
 * did not run) is 0, or an empty list for a list output.
 */
export function evaluate(program: Program, vars: Record<string, Value>): Record<string, Value> {
  const env: Env = new Map();
  for (const [k, v] of Object.entries(vars)) env.set(k, copy(v));
  new Machine(program.text).run(program.statements, env);
  const { outputs } = analyze(program);
  const dims = shapes(program);
  const out: Record<string, Value> = {};
  for (const name of outputs) out[name] = env.get(name) ?? (dims[name] ? [] : 0);
  return out;
}

// ---- static analysis --------------------------------------------------------------------------

function reads(e: Expr, into: string[]): void {
  switch (e.t) {
    case 'var': into.push(e.name); break;
    case 'neg': case 'not': reads(e.x, into); break;
    case 'bin': reads(e.l, into); reads(e.r, into); break;
    case 'call': e.args.forEach((a) => reads(a, into)); break;
    case 'index': reads(e.base, into); e.idx.forEach((i) => reads(i, into)); break;
    case 'list': e.items.forEach((i) => reads(i, into)); break;
    default: break;
  }
}

/** Every statement in source order, loop parts in the order they first run (init, condition, body, step). */
function walk(list: Stmt[], visit: (s: Stmt, phase: 'stmt' | 'cond', cond?: Expr) => void): void {
  for (const s of list) {
    switch (s.t) {
      case 'if':
        visit(s, 'cond', s.cond);
        walk(s.then, visit);
        if (s.else) walk(s.else, visit);
        break;
      case 'while':
        visit(s, 'cond', s.cond);
        walk(s.body, visit);
        break;
      case 'do':
        walk(s.body, visit);
        visit(s, 'cond', s.cond);
        break;
      case 'for':
        if (s.init) walk([s.init], visit);
        if (s.cond) visit(s, 'cond', s.cond);
        walk(s.body, visit);
        if (s.step) walk([s.step], visit);
        break;
      default:
        visit(s, 'stmt');
    }
  }
}

/**
 * Inputs: names read before any assignment in source order (constants and local names excluded).
 * Outputs: assigned names, in first-assigned order, except names declared local.
 */
export function analyze(program: Program): { inputs: string[]; outputs: string[] } {
  const inputs: string[] = [];
  const outputs: string[] = [];
  const assigned = new Set<string>();
  const locals = new Set<string>();
  walk(program.statements, (s) => {
    if (s.t === 'local') s.names.forEach((n) => locals.add(n));
  });
  const read = (e: Expr) => {
    const used: string[] = [];
    reads(e, used);
    for (const n of used) if (!assigned.has(n) && !CONSTANTS.has(n) && !locals.has(n) && !inputs.includes(n)) inputs.push(n);
  };
  walk(program.statements, (s, phase, cond) => {
    if (phase === 'cond') return read(cond!);
    if (s.t !== 'assign') return;
    s.idx.forEach(read);
    read(s.expr);
    // a compound assignment reads the old value; a plain element write creates the list when it is new
    if (s.op !== '=' && !s.idx.length && !assigned.has(s.name) && !locals.has(s.name) && !inputs.includes(s.name)) inputs.push(s.name);
    assigned.add(s.name);
    if (!locals.has(s.name) && !outputs.includes(s.name)) outputs.push(s.name);
  });
  return { inputs, outputs };
}

/**
 * How many list levels each variable has: 0 a number, 1 a list, 2 a 2D list. Learned from how the program
 * uses it: indexing (x[i] is a list, m[i][j] a 2D list), list functions, list literals and zeros, and
 * assignments that copy one variable into another. Throws when a variable would need more than 2 levels.
 */
export function shapes(program: Program): Record<string, 0 | 1 | 2> {
  const dims = new Map<string, number>();
  const at = (n: string) => dims.get(n) ?? 0;
  const raise = (n: string, d: number, pos: number): boolean => {
    if (d > 2) throw new FormulaError(`${n} would be a list of more than two levels; formulas hold numbers, lists and 2D lists (${lineCol(program.text, pos)})`, pos);
    if (d > at(n)) {
      dims.set(n, d);
      return true;
    }
    return false;
  };
  const exprDims = (e: Expr): number => {
    switch (e.t) {
      case 'var': return at(e.name);
      case 'index': return Math.max(0, exprDims(e.base) - e.idx.length);
      case 'list': return 1 + Math.max(0, ...e.items.map(exprDims));
      case 'call':
        if (e.name === 'zeros') return e.args.length;
        if (e.name === 'if') return Math.max(exprDims(e.args[1]), exprDims(e.args[2]));
        return 0;
      default: return 0;
    }
  };
  // Evidence from reading: an indexed variable has at least as many levels as indices.
  const evidence = (e: Expr): boolean => {
    let changed = false;
    const visit = (x: Expr) => {
      if (x.t === 'index' && x.base.t === 'var') changed = raise(x.base.name, x.idx.length + 0, x.pos) || changed;
      if (x.t === 'call' && LIST_FUNCTIONS.has(x.name) && x.name !== 'zeros' && x.args[0]?.t === 'var') {
        changed = raise(x.args[0].name, x.name === 'rows' || x.name === 'cols' ? 2 : 1, x.pos) || changed;
      }
      switch (x.t) {
        case 'neg': case 'not': visit(x.x); break;
        case 'bin': visit(x.l); visit(x.r); break;
        case 'call': x.args.forEach(visit); break;
        case 'index': visit(x.base); x.idx.forEach(visit); break;
        case 'list': x.items.forEach(visit); break;
        default: break;
      }
    };
    visit(e);
    return changed;
  };
  for (let round = 0; round < 8; round++) {
    let changed = false;
    walk(program.statements, (s, phase, cond) => {
      if (phase === 'cond') {
        changed = evidence(cond!) || changed;
        return;
      }
      if (s.t !== 'assign') return;
      s.idx.forEach((i) => (changed = evidence(i) || changed));
      changed = evidence(s.expr) || changed;
      changed = raise(s.name, s.idx.length + exprDims(s.expr), s.pos) || changed;
      // y = x with y used as a list makes x a list too
      if (s.op === '=' && !s.idx.length && s.expr.t === 'var') changed = raise(s.expr.name, at(s.name), s.pos) || changed;
    });
    if (!changed) break;
  }
  return Object.fromEntries([...dims].map(([k, v]) => [k, v as 0 | 1 | 2]));
}

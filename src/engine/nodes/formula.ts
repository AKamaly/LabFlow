// The formula node: a small text language for equations, conditions, loops and lists in one node.
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import { analyze, evaluate, FormulaError, parseFormula, shapes, type Program, type Value } from '../formula/eval';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { real } from './math-ext';

const F = { k: 'f64' } as const;
const DEFAULT_TEXT = 'y = x';

interface FormulaCfg { text: string }

const textSchema = z.string().default(DEFAULT_TEXT).superRefine((t, ctx) => {
  try {
    shapes(parseFormula(t));
  } catch (e) {
    if (e instanceof FormulaError) ctx.addIssue({ code: 'custom', message: e.message });
    else throw e;
  }
});

// Parsing and analysis are cheap, but the editor asks often, so keep the last few.
interface Compiled { program: Program; inputs: string[]; outputs: string[]; dims: Record<string, 0 | 1 | 2> }
const cache = new Map<string, Compiled>();
function compiled(text: string): Compiled {
  let hit = cache.get(text);
  if (!hit) {
    const program = parseFormula(text);
    hit = { program, ...analyze(program), dims: shapes(program) };
    if (cache.size >= 64) cache.delete(cache.keys().next().value as string);
    cache.set(text, hit);
  }
  return hit;
}

const LIST_TYPES: Record<0 | 1 | 2, DataType> = { 0: F, 1: { k: 'array', of: F }, 2: { k: 'array', of: { k: 'array', of: F } } };

type Env = Record<string, unknown>;

function toValue(v: unknown, name: string, dims: number): Value {
  if (dims === 0) return real(v, `Formula input ${name}`);
  if (!Array.isArray(v)) throw new Error(`Formula input ${name} needs a list.`);
  return v.map((x) => (dims === 2 ? (x as unknown[]).map((y) => real(y, `Formula input ${name}`)) : real(x, `Formula input ${name}`))) as Value;
}

/** Evaluates the program once per position of any list wired to a number input; list inputs pass whole. */
function run(c: Compiled, env: Env): Record<string, unknown> {
  const spread = Object.entries(env).filter(([name, v]) => (c.dims[name] ?? 0) === 0 && Array.isArray(v));
  if (spread.length) {
    const n = Math.min(...spread.map(([, v]) => (v as unknown[]).length));
    const rows: Record<string, unknown>[] = [];
    for (let k = 0; k < n; k++) {
      rows.push(run(c, Object.fromEntries(Object.entries(env).map(([name, v]) =>
        [name, (c.dims[name] ?? 0) === 0 && Array.isArray(v) ? v[k] : v]))));
    }
    return Object.fromEntries(c.outputs.map((o) => [o, rows.map((r) => r[o])]));
  }
  const vars: Record<string, Value> = {};
  for (const [name, v] of Object.entries(env)) vars[name] = toValue(v, name, c.dims[name] ?? 0);
  return evaluate(c.program, vars);
}

const formula: NodeDef<FormulaCfg> = {
  kind: 'math.formula', title: 'Formula', category: 'Math', aliases: ['formula', 'equation', 'expression', 'calculator', 'script', 'formula node'], glyph: 'f(x)',
  inputs: (c): PortDef[] => {
    const { inputs, dims } = compiled(c.text);
    return inputs.map((id) => ({ id, label: id, type: (dims[id] ?? 0) === 0 ? { numeric: true } : LIST_TYPES[dims[id]] }));
  },
  outputs: (c): PortDef[] => {
    const { inputs, outputs, dims } = compiled(c.text);
    const spreadBy = inputs.find((id) => (dims[id] ?? 0) === 0);
    return outputs.map((id) => {
      const el = LIST_TYPES[dims[id] ?? 0];
      return { id, label: id, type: spreadBy ? { shapeOf: spreadBy, el } : el };
    });
  },
  config: z.object({ text: textSchema }), effects: 'pure',
  doc: 'Computes equations and small programs written as text, such as "y = a*sin(x) + b; z = y^2". Statements are separated by a semicolon or a new line. Every name that is read before it is assigned becomes an input, and every assigned name becomes an output (names after "local" stay inside). It supports + - * / ^ and % (floored), comparisons and && || ! that give 1 or 0, if(c, a, b), if / else, while, do while and for loops with break and continue, blocks in { }, += -= *= /= ++ and --, and // or /* */ comments. Lists use indexes from 0: x[i], m[row][col] (or m[row, col]), [1, 2, 3] literals, zeros(n) and zeros(rows, cols), len, rows, cols, sum, mean, and min or max of a list; writing one past the end of a list adds an element, so a loop can build an output list. Functions: sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, asinh, acosh, atanh, cot, sec, csc, exp, expm1, ln, log1p, log10, log2, pow10, sqrt, cbrt, sq, abs, sign, floor, ceil, round, trunc, pow, mod, rem, hypot, min, max, clamp, deg, rad and isnan, with the constants pi and e. A number input given a list runs the program once per position. Mistakes are reported with their line and column when you edit the text, and a loop that runs more than ten million times stops with an error.',
  evaluate: (i, _c, cfg) => {
    const c = compiled(cfg.text);
    const env: Env = {};
    for (const id of c.inputs) env[id] = i[id];
    return run(c, env);
  },
};

export function registerFormula(reg: NodeRegistry): void {
  reg.register(formula);
}

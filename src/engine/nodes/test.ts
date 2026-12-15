// Unit test nodes. Each node records one result row for its run and never stops the program, so a failed check
// does not hide the checks after it. The runner (src/engine/testing/runner.ts) collects the rows with collectChecks.
// Rows are also kept per run so a plain Run in the editor can read them with takeChecks.
import { z } from 'zod';
import type { NodeContext, NodeDef, NodeRegistry, PortDef } from '../registry';

export interface CheckRow { name: string; pass: boolean; detail: string }
type Sink = (row: CheckRow) => void;

const sinks = new Map<string, Sink>();
const rows = new Map<string, CheckRow[]>();   // runId -> rows, newest runs kept

/** Sends every row recorded under `runId` to `sink` until the returned function is called. */
export function collectChecks(runId: string, sink: Sink): () => void {
  sinks.set(runId, sink);
  return () => {
    if (sinks.get(runId) === sink) sinks.delete(runId);
  };
}

/** Returns and clears the rows kept for a run. */
export function takeChecks(runId: string): CheckRow[] {
  const r = rows.get(runId) ?? [];
  rows.delete(runId);
  return r;
}

function record(ctx: NodeContext, name: string, pass: boolean, detail: string): void {
  let list = rows.get(ctx.runId);
  if (!list) {
    rows.set(ctx.runId, (list = []));
    if (rows.size > 50) rows.delete(rows.keys().next().value as string);
  }
  const row: CheckRow = { name, pass, detail };
  list.push(row);
  sinks.get(ctx.runId)?.(row);
  ctx.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
}

function show(v: unknown): string {
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'string') return JSON.stringify(v);
  if (v instanceof Uint8Array) return `bytes[${v.length}]`;
  let s: string;
  try {
    s = JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x)) ?? String(v);
  } catch {
    s = String(v);
  }
  return s.length > 120 ? `${s.slice(0, 117)}...` : s;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || (Number.isNaN(a) && Number.isNaN(b));
  if (a === b) return true;
  if (a instanceof Uint8Array && b instanceof Uint8Array) return a.length === b.length && a.every((x, i) => x === b[i]);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

const F = { k: 'f64' } as const;
const B = { k: 'bool' } as const;
const NAME = z.object({ name: z.string().default('') });
const FAIL = z.object({ name: z.string().default(''), message: z.string().default('Failed on purpose.') });
const PASS_OUT: PortDef = { id: 'pass', label: 'pass', type: B };
const ALIASES = ['check', 'assert', 'expect', 'unit test'];

type Cfg = z.infer<typeof NAME>;
const nameOf = (c: Cfg, fallback: string): string => c.name.trim() || fallback;

const equal: NodeDef<Cfg> = {
  kind: 'test.equal', title: 'Check Equal', category: 'Program', aliases: [...ALIASES, 'equals', 'assert equal'], glyph: '=',
  inputs: [{ id: 'actual', label: 'actual', type: { any: true } }, { id: 'expected', label: 'expected', type: { any: true } }],
  outputs: [PASS_OUT], effects: 'io', config: NAME,
  doc: 'Records a result row that passes when actual and expected are the same value. Lists and records compare element by element. A failure is recorded and the program keeps running.',
  evaluate: (i, ctx, c) => {
    const pass = deepEqual(i.actual, i.expected);
    record(ctx, nameOf(c, 'Equal'), pass, pass ? `actual ${show(i.actual)}` : `expected ${show(i.expected)}, actual ${show(i.actual)}`);
    return { pass };
  },
};

const near: NodeDef<Cfg> = {
  kind: 'test.near', title: 'Check Near', category: 'Program', aliases: [...ALIASES, 'approx', 'within tolerance', 'assert near'], glyph: '~',
  inputs: [{ id: 'actual', label: 'actual', type: F }, { id: 'expected', label: 'expected', type: F },
    { id: 'tolerance', label: 'tolerance', type: F, optional: true, default: 1e-6 }],
  outputs: [PASS_OUT], effects: 'io', config: NAME,
  doc: 'Records a result row that passes when actual is within the tolerance of expected. The row lists the actual value, the expected value and the tolerance. Use it for measured numbers, where an exact match is not expected.',
  evaluate: (i, ctx, c) => {
    const actual = Number(i.actual);
    const expected = Number(i.expected);
    const tol = Math.abs(Number(i.tolerance ?? 1e-6));
    const diff = Math.abs(actual - expected);
    const pass = diff <= tol;
    record(ctx, nameOf(c, 'Near'), pass, `actual ${actual}, expected ${expected}, tolerance ${tol}${Number.isFinite(diff) ? ` (off by ${diff})` : ''}`);
    return { pass };
  },
};

const isTrue: NodeDef<Cfg> = {
  kind: 'test.true', title: 'Check True', category: 'Program', aliases: [...ALIASES, 'assert true', 'is true'], glyph: 'T',
  inputs: [{ id: 'value', label: 'value', type: B }],
  outputs: [PASS_OUT], effects: 'io', config: NAME,
  doc: 'Records a result row that passes when the input is true.',
  evaluate: (i, ctx, c) => {
    const pass = i.value === true;
    record(ctx, nameOf(c, 'True'), pass, `value ${show(i.value)}, expected true`);
    return { pass };
  },
};

const inRange: NodeDef<Cfg> = {
  kind: 'test.inRange', title: 'Check In Range', category: 'Program', aliases: [...ALIASES, 'between', 'limits', 'assert range'], glyph: '[]',
  inputs: [{ id: 'value', label: 'value', type: F }, { id: 'low', label: 'low', type: F }, { id: 'high', label: 'high', type: F }],
  outputs: [PASS_OUT], effects: 'io', config: NAME,
  doc: 'Records a result row that passes when the value lies between low and high, both ends included.',
  evaluate: (i, ctx, c) => {
    const v = Number(i.value);
    const lo = Number(i.low);
    const hi = Number(i.high);
    const pass = v >= lo && v <= hi;
    record(ctx, nameOf(c, 'In range'), pass, `value ${v}, allowed ${lo} to ${hi}`);
    return { pass };
  },
};

const fail: NodeDef<z.infer<typeof FAIL>> = {
  kind: 'test.fail', title: 'Fail Check', category: 'Program', aliases: [...ALIASES, 'fail', 'always fail', 'not reached'], glyph: 'X',
  inputs: [{ id: 'after', label: 'after', type: { any: true }, optional: true, default: 0 }],
  outputs: [PASS_OUT], effects: 'io', config: FAIL,
  doc: 'Records a failed result row with the message from its settings. Put it in a branch that should never run. The program keeps running after it. Wire something into after to run it later in the flow.',
  evaluate: (_i, ctx, c) => {
    record(ctx, c.name.trim() || 'Fail', false, c.message);
    return { pass: false };
  },
};

export function registerTest(reg: NodeRegistry): void {
  for (const d of [equal, near, isTrue, inRange, fail]) reg.register(d);
}

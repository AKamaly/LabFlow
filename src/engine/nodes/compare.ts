// Compare nodes. They work element by element on lists.
import { z } from 'zod';
import { deepEqual } from '../../shared/types/equal';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { broadcast } from './util';

const B = { k: 'bool' } as const;

type Cmp = (a: any, b: any) => boolean;
function compare(kind: string, title: string, glyph: string, aliases: string[], doc: string, numeric: boolean, f: Cmp): NodeDef {
  const inputs: PortDef[] = numeric
    ? [{ id: 'a', label: 'a', type: { numeric: true } }, { id: 'b', label: 'b', type: { numeric: true } }]
    : [{ id: 'a', label: 'a', type: { any: true } }, { id: 'b', label: 'b', type: { sameAs: 'a' } }];
  return {
    kind, title, category: 'Compare', aliases, glyph, inputs, outputs: [{ id: 'value', label: 'result', type: { shapeOf: 'a', el: B } }],
    effects: 'pure', doc,
    evaluate: (i) => ({ value: broadcast([i.a, i.b], ([a, b]) => f(a, b)) }),
  };
}

type Inclusive = 'both' | 'low' | 'high' | 'none';
const inRange: NodeDef<{ inclusive: Inclusive }> = {
  kind: 'cmp.inRange', title: 'In Range', category: 'Compare', aliases: ['range', 'between', 'limits', 'coerce'], glyph: 'lo<x<hi',
  inputs: [{ id: 'lo', label: 'low', type: { numeric: true } }, { id: 'x', label: 'x', type: { numeric: true } }, { id: 'hi', label: 'high', type: { numeric: true } }],
  outputs: [{ id: 'inRange', label: 'in range', type: { shapeOf: 'x', el: B } }, { id: 'coerced', label: 'coerced x', type: { sameAs: 'x' } }],
  config: z.object({ inclusive: z.enum(['both', 'low', 'high', 'none']).default('both') }),
  effects: 'pure',
  doc: 'Checks whether x lies between low and high. The inclusive setting decides whether each end counts: both, low only, high only or none. The second output is x clamped into the low to high span.',
  evaluate: (i, _c, cfg) => ({
    inRange: broadcast([i.lo, i.x, i.hi], ([lo, x, hi]) => {
      const aboveLo = cfg.inclusive === 'both' || cfg.inclusive === 'low' ? x >= lo : x > lo;
      const belowHi = cfg.inclusive === 'both' || cfg.inclusive === 'high' ? x <= hi : x < hi;
      return aboveLo && belowHi;
    }),
    coerced: broadcast([i.lo, i.x, i.hi], ([lo, x, hi]) => Math.min(Math.max(Number(x), Number(lo)), Number(hi))),
  }),
};

const select: NodeDef = {
  kind: 'cmp.select', title: 'Select', category: 'Compare', aliases: ['select', 'if', 'choose', 'ternary', 'mux'], glyph: '?:',
  inputs: [{ id: 's', label: 'select', type: B }, { id: 't', label: 'if true', type: { any: true } }, { id: 'f', label: 'if false', type: { sameAs: 't' } }],
  outputs: [{ id: 'value', label: 'value', type: { sameAs: 't' } }], effects: 'pure',
  doc: 'Passes the true input when select is true, and the false input otherwise. Both inputs must have the same type.',
  evaluate: (i) => ({ value: i.s ? i.t : i.f }),
};

export function registerCompare(reg: NodeRegistry): void {
  // Records, lists and variants compare by value (bigint-safe); scalars with ===, so NaN is not equal to NaN.
  const eq = (a: any, b: any) => a === b || (typeof a === 'object' && a !== null && deepEqual(a, b));
  const defs: NodeDef<any>[] = [
    compare('cmp.eq', 'Equal', '=', ['=', '==', 'equal', 'equals'], 'Gives true when a and b are equal. Works on numbers, text and true/false values, element by element for lists.', false, eq),
    compare('cmp.ne', 'Not Equal', '!=', ['!=', '<>', 'not equal'], 'Gives true when a and b differ.', false, (a, b) => !eq(a, b)),
    compare('cmp.gt', 'Greater', '>', ['>', 'greater', 'greater than'], 'Gives true when a is larger than b, element by element for lists.', true, (a, b) => a > b),
    compare('cmp.ge', 'Greater or Equal', '>=', ['>=', 'greater or equal'], 'Gives true when a is larger than or equal to b.', true, (a, b) => a >= b),
    compare('cmp.lt', 'Less', '<', ['<', 'less', 'less than'], 'Gives true when a is smaller than b.', true, (a, b) => a < b),
    compare('cmp.le', 'Less or Equal', '<=', ['<=', 'less or equal'], 'Gives true when a is smaller than or equal to b.', true, (a, b) => a <= b),
    inRange,
    select,
  ];
  for (const d of defs) reg.register(d);
}

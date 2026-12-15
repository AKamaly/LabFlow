// Small helpers shared by the node files.
import { defaultValue, type DataType } from '../../shared/types/datatype';
import { typeOfValue } from '../registry';

/** Applies fn element-wise. Lists combine by position and stop at the shortest; scalars broadcast. */
export function broadcast(args: unknown[], fn: (xs: any[]) => unknown): unknown {
  if (args.some(Array.isArray)) {
    const lists = args.filter(Array.isArray) as unknown[][];
    const n = Math.min(...lists.map((l) => l.length));
    const out: unknown[] = [];
    for (let i = 0; i < n; i++) out.push(broadcast(args.map((a) => (Array.isArray(a) ? a[i] : a)), fn));
    return out;
  }
  return fn(args);
}

/** The default for a value's own type (used where the declared type is not available at run time). */
export function defaultLike(v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v) && !('status' in v && 'code' in v && 'source' in v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = defaultLike(x);
    return out;
  }
  return defaultValue(typeOfValue(v) as DataType);
}

export const num = (v: unknown): number => Number(v);

/** Variable-count input ids in0..in{n-1}. */
export const indexedIds = (count: number): string[] => Array.from({ length: count }, (_, i) => `in${i}`);

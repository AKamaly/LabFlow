// Case selector matching: the one implementation the compiler and packed libraries share (Minor 9).
// Rules: true/false; whole numbers, a..b, ..b and a.. split on commas, for every integer kind (an i64 selector is
// a bigint and is compared as one, I8); exact text, or text without regard to case (ignoreCase); choice names (a name,
// or names split on commas); an error cluster: 'Error' (status true) and 'No Error' (also 'true' and 'false').

import type { DataType } from '../shared/types/datatype';

/** The selector kinds a Case accepts. */
export const CASE_SELECT_KINDS: ReadonlySet<string> = new Set(['bool', 'u8', 'i16', 'u16', 'i32', 'u32', 'i64', 'string', 'enum', 'error']);

export interface CaseMatchOptions {
  /** Text selectors: match frames without regard to case. */
  ignoreCase?: boolean;
}

const INTEGER_KINDS = new Set(['u8', 'i16', 'u16', 'i32', 'u32', 'i64']);

export interface CaseFrameSpec { match?: string[]; isDefault?: boolean; id: string }

export type CaseMatchResult =
  | { ok: true; matchers: ((v: unknown) => boolean)[]; covered: boolean }
  | { ok: false; error: string };

type Range = [bigint | null, bigint | null];   // null: open end

function parseRange(s: string): Range | null {
  if (/^-?\d+$/.test(s)) {
    const n = BigInt(s);
    return [n, n];
  }
  const m = /^(-?\d+)?\s*\.\.\s*(-?\d+)?$/.exec(s);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  return [m[1] === undefined ? null : BigInt(m[1]), m[2] === undefined ? null : BigInt(m[2])];
}

/** The selector value as a bigint (integer selectors), or null when it is not a whole number. */
function asBig(v: unknown): bigint | null {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isInteger(v)) return BigInt(v);
  return null;
}

/** How a frame is named in messages: its match list, Default, or its id. */
export function caseFrameLabel(f: CaseFrameSpec): string {
  if (f.match?.length) return `"${f.match.join(', ')}"`;
  return f.isDefault ? '"Default"' : `"${f.id}"`;
}

/**
 * One matcher per frame for selector type `sel`, and whether the frames cover every value without a default.
 * A match entry that does not fit the selector type is an error naming the frame.
 */
export function caseMatchers(sel: DataType, frames: CaseFrameSpec[], opts: CaseMatchOptions = {}): CaseMatchResult {
  const matchers: ((v: unknown) => boolean)[] = [];
  let covered = false;
  const bad = (f: CaseFrameSpec, msg: string): CaseMatchResult => ({ ok: false, error: `frame ${caseFrameLabel(f)} matches ${msg}` });
  if (sel.k === 'bool') {
    const seen = new Set<boolean>();
    for (const f of frames) {
      const vals = new Set<boolean>();
      for (const e of f.match ?? []) {
        const s = e.trim().toLowerCase();
        if (s !== 'true' && s !== 'false') return bad(f, `"${e}", but the selector is true/false.`);
        vals.add(s === 'true');
        seen.add(s === 'true');
      }
      matchers.push((v) => vals.has(v === true));
    }
    covered = seen.size === 2;
  } else if (sel.k === 'error') {
    const seen = new Set<boolean>();
    for (const f of frames) {
      const vals = new Set<boolean>();
      for (const e of (f.match ?? []).flatMap((x) => x.split(','))) {
        const s = e.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!s) continue;
        const isErr = s === 'error' || s === 'true' ? true : s === 'no error' || s === 'false' ? false : null;
        if (isErr === null) return bad(f, `"${e.trim()}", but the selector is an error: use Error or No Error.`);
        vals.add(isErr);
        seen.add(isErr);
      }
      matchers.push((v) => vals.has(!!v && typeof v === 'object' && (v as { status?: unknown }).status === true));
    }
    covered = seen.size === 2;
  } else if (INTEGER_KINDS.has(sel.k)) {
    for (const f of frames) {
      const ranges: Range[] = [];
      for (const e of (f.match ?? []).flatMap((x) => x.split(','))) {
        const s = e.trim();
        if (!s) continue;
        const r = parseRange(s);
        if (!r) return bad(f, `"${s}", which is not a whole number or a range like 2..5.`);
        ranges.push(r);
      }
      matchers.push((v) => {
        const n = asBig(v);
        if (n === null) return false;
        for (const [lo, hi] of ranges) if ((lo === null || n >= lo) && (hi === null || n <= hi)) return true;
        return false;
      });
    }
  } else if (sel.k === 'enum') {
    const seen = new Set<number>();
    for (const f of frames) {
      const vals = new Set<number>();
      for (const e of f.match ?? []) {
        const names = sel.items.includes(e) ? [e] : e.split(',').map((x) => x.trim()).filter(Boolean);
        for (const name of names) {
          const i = sel.items.indexOf(name);
          if (i < 0) return bad(f, `"${name}", which is not one of the choices.`);
          vals.add(i);
          seen.add(i);
        }
      }
      matchers.push((v) => vals.has(v as number));
    }
    covered = sel.items.every((_, i) => seen.has(i));
  } else if (opts.ignoreCase) {
    for (const f of frames) {
      const vals = new Set((f.match ?? []).map(fold));
      matchers.push((v) => typeof v === 'string' && vals.has(fold(v)));
    }
  } else {
    for (const f of frames) {
      const vals = new Set(f.match ?? []);
      matchers.push((v) => vals.has(v as string));
    }
  }
  return { ok: true, matchers, covered };
}

/** Text folded for a case-insensitive match. */
function fold(s: string): string {
  return s.toLocaleLowerCase('en-US');
}

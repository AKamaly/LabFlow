// More time nodes. A time is milliseconds since 1 January 1970 UTC.
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry } from '../registry';

const T = { k: 'time' } as const;
const F = { k: 'f64' } as const;
const zone = z.enum(['utc', 'local']).default('utc');
type Zone = 'utc' | 'local';

const PART_NAMES = ['year', 'month', 'day', 'hour', 'minute', 'second', 'ms'] as const;
export const PARTS_TYPE: DataType = { k: 'record', fields: PART_NAMES.map((name) => ({ name, type: { k: 'i32' } as DataType })) };

/** Builds a time from calendar parts. Out-of-range parts carry over (month 13 is January of the next year). Years 0 to 99 are real years. */
export function fromParts(y: number, mo: number, d: number, h: number, mi: number, s: number, ms: number, z: Zone): number {
  const dt = new Date(2000, 0, 1);
  if (z === 'utc') {
    dt.setUTCFullYear(y, mo - 1, d);
    dt.setUTCHours(h, mi, s, ms);
  } else {
    dt.setFullYear(y, mo - 1, d);
    dt.setHours(h, mi, s, ms);
  }
  return dt.getTime();
}

const toParts: NodeDef<{ zone: Zone }> = {
  kind: 'time.toParts', title: 'Time to Parts', category: 'Timing', aliases: ['time to parts', 'date to parts', 'split time', 'year month day'], glyph: 'y-m-d',
  inputs: [{ id: 't', label: 'time', type: T }], outputs: [{ id: 'parts', label: 'parts', type: PARTS_TYPE }],
  config: z.object({ zone }), effects: 'pure',
  doc: 'Splits a time into a record with year, month (1 to 12), day, hour, minute, second and ms. The zone setting picks UTC (the default) or the Mac\'s local time.',
  evaluate: (i, _c, cfg) => {
    const d = new Date(Number(i.t));
    if (Number.isNaN(d.getTime())) throw new Error('Time to Parts needs a valid time.');
    const u = cfg.zone === 'utc';
    return {
      parts: {
        year: u ? d.getUTCFullYear() : d.getFullYear(), month: (u ? d.getUTCMonth() : d.getMonth()) + 1, day: u ? d.getUTCDate() : d.getDate(),
        hour: u ? d.getUTCHours() : d.getHours(), minute: u ? d.getUTCMinutes() : d.getMinutes(), second: u ? d.getUTCSeconds() : d.getSeconds(),
        ms: u ? d.getUTCMilliseconds() : d.getMilliseconds(),
      },
    };
  },
};

const fromPartsNode: NodeDef<{ zone: Zone }> = {
  kind: 'time.fromParts', title: 'Parts to Time', category: 'Timing', aliases: ['parts to time', 'make time', 'date from parts', 'build date'], glyph: 'ymd>',
  inputs: [{ id: 'parts', label: 'parts', type: PARTS_TYPE }], outputs: [{ id: 't', label: 'time', type: T }],
  config: z.object({ zone }), effects: 'pure',
  doc: 'Builds a time from a record with year, month (1 to 12), day, hour, minute, second and ms. Parts that are out of range carry over, so day 32 of January is the 1st of February. The zone setting picks UTC (the default) or the Mac\'s local time.',
  evaluate: (i, _c, cfg) => {
    const p = i.parts as Record<(typeof PART_NAMES)[number], number>;
    const t = fromParts(Number(p.year), Number(p.month), Number(p.day), Number(p.hour), Number(p.minute), Number(p.second), Number(p.ms), cfg.zone);
    if (Number.isNaN(t)) throw new Error('Parts to Time got parts that are not a valid date.');
    return { t };
  },
};

const add: NodeDef = {
  kind: 'time.add', title: 'Add to Time', category: 'Timing', aliases: ['add time', 'time plus', 'offset time', 'shift time'], glyph: 't+ms',
  inputs: [{ id: 't', label: 'time', type: T }, { id: 'ms', label: 'milliseconds', type: F }], outputs: [{ id: 't', label: 'time', type: T }], effects: 'pure',
  doc: 'Gives a time moved later by a number of milliseconds. A negative number moves it earlier.',
  evaluate: (i) => ({ t: Number(i.t) + Number(i.ms) }),
};

const diff: NodeDef = {
  kind: 'time.diff', title: 'Time Difference', category: 'Timing', aliases: ['time difference', 'time between', 'duration', 'subtract time'], glyph: 'a-b',
  inputs: [{ id: 'a', label: 'a', type: T }, { id: 'b', label: 'b', type: T }], outputs: [{ id: 'ms', label: 'milliseconds', type: F }], effects: 'pure',
  doc: 'Gives how many milliseconds a is after b. The result is negative when a is earlier than b.',
  evaluate: (i) => ({ ms: Number(i.a) - Number(i.b) }),
};

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/;

/** Reads ISO 8601 (YYYY-MM-DD, optionally with T or a space and hh:mm[:ss[.fff]] and Z or +hh:mm). Null when it is not a real date and time. */
export function parseIso(text: string, z: Zone = 'utc'): number | null {
  const m = ISO.exec(text.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number);
  const ms = m[7] ? Math.floor(Number(`0.${m[7]}`) * 1000) : 0;
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 59) return null;
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (d < 1 || d > days) return null;
  if (m[8] && m[8] !== 'Z') {
    const sign = m[8][0] === '-' ? -1 : 1;
    const digits = m[8].slice(1).replace(':', '');
    const [oh, om] = [Number(digits.slice(0, 2)), Number(digits.slice(2) || '0')];
    if (oh > 23 || om > 59) return null;
    return fromParts(y, mo, d, h, mi, s, ms, 'utc') - sign * (oh * 60 + om) * 60000;
  }
  return fromParts(y, mo, d, h, mi, s, ms, m[8] === 'Z' ? 'utc' : z);
}

const parse: NodeDef<{ zone: Zone }> = {
  kind: 'time.parse', title: 'Parse Time', category: 'Timing', aliases: ['parse time', 'iso 8601', 'text to time', 'parse date', 'from iso'], glyph: '"t"',
  inputs: [{ id: 'text', label: 'text', type: { k: 'string' } }],
  outputs: [{ id: 't', label: 'time', type: T }, { id: 'ok', label: 'valid', type: { k: 'bool' } }],
  config: z.object({ zone }), effects: 'pure',
  doc: 'Reads an ISO 8601 date and time such as 2026-12-14T09:08:07.654Z, 2026-12-14T10:08+01:00 or just 2026-12-14. A space may stand in for the T. Text with no Z or offset is read in the zone setting (UTC by default). Text that is not a real date gives 0 and valid is false.',
  evaluate: (i, _c, cfg) => {
    const t = parseIso(String(i.text), cfg.zone);
    return t === null ? { t: 0, ok: false } : { t, ok: true };
  },
};

const elapsed: NodeDef = {
  kind: 'time.elapsed', title: 'Elapsed Time', category: 'Timing', aliases: ['elapsed', 'time since', 'timeout', 'has elapsed', 'stopwatch'], glyph: 'dt',
  inputs: [{ id: 'start', label: 'start', type: T }, { id: 'target', label: 'target ms', type: F, optional: true }],
  outputs: [{ id: 'elapsed', label: 'elapsed ms', type: F }, { id: 'reached', label: 'reached', type: { k: 'bool' } }], effects: 'pure',
  doc: 'Gives the milliseconds between a start time and now. The reached output is true once that is at least the target, and stays false when no target is wired. Use it in a loop to wait for a timeout.',
  evaluate: (i, ctx) => {
    const elapsedMs = ctx.clock.now() - Number(i.start);
    return { elapsed: elapsedMs, reached: i.target !== undefined && elapsedMs >= Number(i.target) };
  },
};

export function registerTimeExt(reg: NodeRegistry): void {
  for (const d of [toParts, fromPartsNode, add, diff, parse, elapsed]) reg.register(d);
}

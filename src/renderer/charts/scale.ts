// Axis math for charts: the range an axis shows (autoscale or manual, linear or log), its ticks, and the
// value-to-pixel transform. Pure, no DOM.
import type { Axis } from '../../shared/charts';

export interface Range { min: number; max: number }

/** The finite min and max over some arrays (only values above 0 when `positiveOnly`, for a log axis). Null when none. */
export function dataRange(arrays: Iterable<ArrayLike<number>>, positiveOnly = false): Range | null {
  let min = Infinity;
  let max = -Infinity;
  for (const a of arrays) {
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (!Number.isFinite(v) || (positiveOnly && v <= 0)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  return min <= max ? { min, max } : null;
}

/** Widens a range that has no width, so a flat line still draws mid-plot. */
function widen(r: Range, log: boolean): Range {
  if (r.max > r.min) return r;
  if (log) return { min: r.min / 10, max: r.max * 10 };
  const d = r.min === 0 ? 1 : Math.abs(r.min) * 0.1;
  return { min: r.min - d, max: r.max + d };
}

/**
 * The range an axis shows. Autoscale fits the data, padded by `pad` of its span (in decades on a log axis); with no
 * data it falls back to the axis's manual range. Manual uses min and max as set (swapped if reversed). A log axis
 * never goes to 0 or below: a non-positive manual min becomes max / 1000.
 */
export function resolveRange(axis: Pick<Axis, 'auto' | 'min' | 'max' | 'log'>, data: Range | null, pad = 0): Range {
  const log = axis.log;
  let r: Range;
  if (axis.auto && data) {
    r = widen({ ...data }, log);
    if (pad > 0) {
      if (log) {
        const lo = Math.log10(r.min);
        const hi = Math.log10(r.max);
        const p = (hi - lo) * pad;
        r = { min: 10 ** (lo - p), max: 10 ** (hi + p) };
      } else {
        const p = (r.max - r.min) * pad;
        r = { min: r.min - p, max: r.max + p };
      }
    }
  } else {
    r = axis.min <= axis.max ? { min: axis.min, max: axis.max } : { min: axis.max, max: axis.min };
  }
  if (log) {
    if (!(r.max > 0)) r = { min: 0.1, max: 10 };
    else if (!(r.min > 0)) r = { min: r.max / 1000, max: r.max };
  }
  return widen(r, log);
}

/** Maps values on a range to pixels from p0 to p1 (p1 may be below p0, for a y axis), and back. */
export interface Transform { toPx(v: number): number; fromPx(px: number): number }

export function transform(r: Range, p0: number, p1: number, log: boolean): Transform {
  if (log) {
    const a = Math.log10(r.min);
    const b = Math.log10(r.max);
    const k = (p1 - p0) / (b - a || 1);
    return { toPx: (v) => (v > 0 ? p0 + (Math.log10(v) - a) * k : NaN), fromPx: (px) => 10 ** (a + (px - p0) / k) };
  }
  const k = (p1 - p0) / (r.max - r.min || 1);
  return { toPx: (v) => p0 + (v - r.min) * k, fromPx: (px) => r.min + (px - p0) / k };
}

/** A tick step of 1, 2 or 5 times a power of ten, giving at most about `count` ticks over `span`. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !(count > 0)) return 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag;
}

/** Tick values inside the range: nice linear steps, or powers of ten (with 2 and 5 between when few decades). */
export function ticks(r: Range, count: number, log: boolean): number[] {
  const out: number[] = [];
  if (log) {
    const lo = Math.floor(Math.log10(r.min));
    const hi = Math.ceil(Math.log10(r.max));
    const decades = hi - lo;
    const every = Math.max(1, Math.ceil(decades / Math.max(1, count)));
    const subs = decades <= Math.max(1, count / 3) ? [1, 2, 5] : [1];
    for (let e = lo; e <= hi; e += every) {
      for (const s of subs) {
        const v = s * 10 ** e;
        if (v >= r.min * (1 - 1e-9) && v <= r.max * (1 + 1e-9)) out.push(Number(v.toPrecision(12)));
      }
    }
    return out;
  }
  const step = niceStep(r.max - r.min, count);
  const first = Math.ceil(r.min / step - 1e-9) * step;
  for (let v = first, i = 0; v <= r.max + step * 1e-9 && i < 1000; v = first + ++i * step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** A tick label: as few digits as the step needs, exponent form for very large or small values. */
export function formatTick(v: number, step: number): string {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e6 || a < 1e-4) return Number(v.toPrecision(3)).toExponential();
  const decimals = Math.max(0, Math.min(10, -Math.floor(Math.log10(Math.abs(step) || 1) + 1e-9)));
  return v.toFixed(decimals);
}

/** A readout value (cursor, legend): six significant digits, trailing zeros trimmed. */
export function formatValue(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e7 || a < 1e-4)) return v.toExponential(4);
  return String(Number(v.toPrecision(6)));
}

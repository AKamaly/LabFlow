// Numeric representations on the panel: the label of each kind in the Representation menu, and how a numeric
// control shows, reads, steps and limits a value of each kind (bigints for i64 and u64, { re, im } for complex).
import { conformNumber, isBigKind, isComplexKind, isIntKind, parseNumericText, type NumericKind } from '../../shared/types/numeric';
import type { MessageKey } from '../i18n';
import { clamp, formatPrintf, parseNumber } from './controls/format';

/** The catalog key of each representation's menu label. */
export const REPRESENTATION_LABELS: Record<NumericKind, MessageKey> = {
  i8: 'inspector.reprI8', i16: 'inspector.reprI16', i32: 'inspector.reprI32', i64: 'inspector.reprI64',
  u8: 'inspector.reprU8', u16: 'inspector.reprU16', u32: 'inspector.reprU32', u64: 'inspector.reprU64',
  f32: 'inspector.reprF32', f64: 'inspector.reprF64', ext: 'inspector.reprExt', c64: 'inspector.reprC64', c128: 'inspector.reprC128',
};

const SPEC = /%(-?)(0?)(\d*)(?:\.(\d+))?([difegxX%])/g;

/** A value of any numeric kind through the control's printf format. */
export function formatNumeric(fmt: string, v: unknown): string {
  if (typeof v === 'bigint') {
    return fmt.replace(SPEC, (m, left: string, zero: string, width: string, _p: string, conv: string) => {
      if (conv === '%') return '%';
      let s: string;
      if (conv === 'd' || conv === 'i') s = v.toString();
      else if (conv === 'x' || conv === 'X') {
        s = (v < 0n ? BigInt.asUintN(64, v) : v).toString(16);
        if (conv === 'X') s = s.toUpperCase();
      } else return formatPrintf(m, Number(v));
      const w = width ? Number(width) : 0;
      if (s.length >= w) return s;
      if (left) return s.padEnd(w);
      return zero ? (s.startsWith('-') ? '-' + s.slice(1).padStart(w - 1, '0') : s.padStart(w, '0')) : s.padStart(w);
    });
  }
  if (v && typeof v === 'object' && 're' in (v as object)) {
    const { re, im } = v as { re: number; im: number };
    return `${formatPrintf(fmt, re)} ${im < 0 ? '-' : '+'} ${formatPrintf(fmt, Math.abs(im))}i`;
  }
  return formatPrintf(fmt, typeof v === 'number' ? v : 0);
}

function clampBig(v: bigint, min: unknown, max: unknown): bigint {
  let r = v;
  if (typeof min === 'number' && Number.isFinite(min) && r < BigInt(Math.ceil(min))) r = BigInt(Math.ceil(min));
  if (typeof max === 'number' && Number.isFinite(max) && r > BigInt(Math.floor(max))) r = BigInt(Math.floor(max));
  return r;
}

/** Reads typed text for a control of `kind` (null: a plain number). Out of range integers are held at the range. */
export function readNumeric(kind: NumericKind | null, text: string, min: unknown, max: unknown): unknown {
  if (!kind || kind === 'f64' || kind === 'ext') {
    const n = parseNumber(text);
    return n === undefined ? undefined : clamp(n, min, max);
  }
  if (isComplexKind(kind)) {
    try {
      return parseNumericText(kind, text);
    } catch {
      return undefined;
    }
  }
  const v = conformNumber(kind, text);
  if (v === undefined) return undefined;
  if (typeof v === 'bigint') return clampBig(v, min, max);
  return conformNumber(kind, clamp(v as number, min, max));
}

/** One arrow-key step up or down, kept inside the kind's range and the control's limits. */
export function stepNumeric(kind: NumericKind | null, v: unknown, step: number, min: unknown, max: unknown): unknown {
  if (kind && isComplexKind(kind)) return v;
  if (kind && isBigKind(kind)) {
    const cur = typeof v === 'bigint' ? v : 0n;
    return conformNumber(kind, String(clampBig(cur + BigInt(Math.trunc(step) || (step > 0 ? 1 : -1)), min, max)));
  }
  const n = (typeof v === 'number' && Number.isFinite(v) ? v : 0) + step;
  const c = clamp(n, min, max);
  return kind && (isIntKind(kind) || kind === 'f32') ? conformNumber(kind, c) : c;
}

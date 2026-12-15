// A small printf for numeric controls: %d, %i, %f, %e, %g, %x, with an optional width and precision.
export function formatPrintf(fmt: string, n: number): string {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? 'NaN' : n > 0 ? 'Inf' : '-Inf';
  return fmt.replace(/%(-?)(0?)(\d*)(?:\.(\d+))?([difegxX%])/g, (_m, left: string, zero: string, width: string, prec: string, conv: string) => {
    if (conv === '%') return '%';
    const p = prec === undefined ? undefined : Number(prec);
    let s: string;
    switch (conv) {
      case 'd': case 'i': s = String(Math.trunc(n)); break;
      case 'f': s = n.toFixed(p ?? 6); break;
      case 'e': s = n.toExponential(p ?? 6).replace(/e([+-])(\d)$/, 'e$10$2'); break;
      case 'g': s = p === 0 ? n.toPrecision(1) : String(Number(n.toPrecision(p ?? 6))); break;
      case 'x': s = Math.trunc(n).toString(16); break;
      default: s = Math.trunc(n).toString(16).toUpperCase();
    }
    const w = width ? Number(width) : 0;
    if (s.length >= w) return s;
    if (left) return s.padEnd(w);
    return zero ? (n < 0 ? '-' + s.slice(1).padStart(w - 1, '0') : s.padStart(w, '0')) : s.padStart(w);
  });
}

/** Parses what a user typed into a numeric control. Returns undefined when it is not a number. */
export function parseNumber(text: string): number | undefined {
  const t = text.trim();
  if (t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

export function clamp(n: number, min?: unknown, max?: unknown): number {
  let v = n;
  if (typeof min === 'number' && v < min) v = min;
  if (typeof max === 'number' && v > max) v = max;
  return v;
}

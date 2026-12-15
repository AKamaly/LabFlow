// Digital waveform graphs: lines of 0/1 samples. Pure, no DOM.

/**
 * The lines a digital graph draws, each a list of 0/1 samples.
 * - A 2D array (Boolean or numbers): one line per row; any non-zero sample is 1.
 * - A 1D array of integers: each sample is a word, read as `bits` lines (bit 0 first).
 * - A 1D Boolean array: one line.
 */
export function digitalLines(value: unknown, bits = 8): number[][] {
  if (!Array.isArray(value) || !value.length) return [];
  const bit = (v: unknown): number => (v === true || (typeof v === 'number' && v !== 0 && Number.isFinite(v)) ? 1 : 0);
  if (value.every(Array.isArray)) return (value as unknown[][]).map((r) => r.map(bit));
  if (value.every((v) => typeof v === 'boolean')) return [value.map(bit)];
  if (value.every((v) => typeof v === 'number')) {
    const n = Math.min(32, Math.max(1, Math.floor(bits)));
    return Array.from({ length: n }, (_, b) => (value as number[]).map((w) => (Math.trunc(w) >>> b) & 1));
  }
  return [];
}

/** Samples in the longest line. */
export function digitalLength(lines: number[][]): number {
  return lines.reduce((m, l) => Math.max(m, l.length), 0);
}

/** The value of each line at sample i (bit 0 is line 0), for a cursor readout. */
export function digitalWordAt(lines: number[][], i: number): number {
  let w = 0;
  lines.forEach((l, b) => {
    if (b < 31 && l[i] === 1) w |= 1 << b;
  });
  return w;
}

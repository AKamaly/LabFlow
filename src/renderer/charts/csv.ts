// Export Data: what a chart shows, as CSV text. Pure, no DOM. Headers are the plot names the user gave (or the
// default names), so they come in already localized.
import type { Series } from './plots';

function cell(v: unknown): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const line = (cells: unknown[]): string => cells.map(cell).join(',');

/** True when every plot has the same x values (one x column is enough). */
function sharedX(series: Series[]): boolean {
  if (series.length < 2) return true;
  const a = series[0].x;
  return series.every((s) => s.x === a || (s.x.length === a.length && Array.prototype.every.call(s.x, (v: number, i: number) => v === a[i])));
}

/**
 * Plots as CSV. Plots on one x: an x column then one column per plot. Plots on different x (XY graphs, waveforms with
 * their own timing): an x and a y column per plot, rows padded with empty cells.
 */
export function seriesCsv(series: Series[], names: string[], xName: string): string {
  if (!series.length) return '';
  if (sharedX(series)) {
    const rows = [line([xName, ...series.map((_, i) => names[i] ?? '')])];
    const n = Math.max(...series.map((s) => s.y.length));
    for (let k = 0; k < n; k++) rows.push(line([series[0].x[k], ...series.map((s) => s.y[k])]));
    return rows.join('\n') + '\n';
  }
  const header: string[] = [];
  series.forEach((_, i) => header.push(`${names[i] ?? ''} ${xName}`.trim(), names[i] ?? ''));
  const rows = [line(header)];
  const n = Math.max(...series.map((s) => s.y.length));
  for (let k = 0; k < n; k++) {
    const cells: unknown[] = [];
    for (const s of series) cells.push(k < s.x.length ? s.x[k] : '', k < s.y.length ? s.y[k] : '');
    rows.push(line(cells));
  }
  return rows.join('\n') + '\n';
}

/** A matrix (intensity, digital lines) as CSV: one row per outer index, no header. */
export function matrixCsv(m: number[][]): string {
  return m.map((r) => line(r)).join('\n') + (m.length ? '\n' : '');
}

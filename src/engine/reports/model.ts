// The plain content model the Excel and Word writers share. The report nodes build one of these
// from a run's results; the writers never invent a value.
export type ReportBlock =
  | { t: 'heading'; text: string }
  | { t: 'text'; text: string }
  | { t: 'table'; rows: unknown[][] }
  | ImageBlock
  | { t: 'measurement'; name: string; value: number; unit: string; low?: number | null; high?: number | null; pass: boolean };
// A picture (an image value, or a graph drawn from run values) as PNG bytes, with its size in pixels.
export type ImageBlock = { t: 'image'; png: Uint8Array; width: number; height: number; caption: string };

export interface ReportContent {
  title: string;
  blocks: ReportBlock[];
  verdict: string;
  footer: string;
}

export const resultWord = (pass: boolean): 'PASS' | 'FAIL' => (pass ? 'PASS' : 'FAIL');
export const cellText = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
export const fixed4 = (v: number | null | undefined): string => (v === null || v === undefined || Number.isNaN(v) ? '' : v.toFixed(4));

/** The size an image is shown at in Word and Excel: its own size, scaled down to fit `maxWidth` pixels. */
export function fitWidth(width: number, height: number, maxWidth = 600): { width: number; height: number } {
  if (width <= maxWidth) return { width, height };
  return { width: maxWidth, height: Math.max(1, Math.round((height * maxWidth) / width)) };
}

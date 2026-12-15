// Pure data side of charts: the rolling history buffer for `chart`, and the replace-on-write shape for `graph` and `xyGraph`.

export type HistoryBuffer = { x: number[]; ys: number[][] };

export interface AppendOptions {
  /** Seconds since the run started, for a number or an f64[] point. Default: one second after the last point. */
  nowSec?: number;
  /** Run start, ms since epoch. A waveform's t0 is measured from it. Default 0. */
  runStartMs?: number;
}

export function emptyHistory(): HistoryBuffer {
  return { x: [], ys: [] };
}

interface WaveformLike { t0: number; dt: number; y: number[] }

function isWaveform(v: unknown): v is WaveformLike {
  if (typeof v !== 'object' || v === null) return false;
  const w = v as Record<string, unknown>;
  return typeof w['t0'] === 'number' && typeof w['dt'] === 'number' && Array.isArray(w['y']);
}

const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === 'number');

/**
 * Returns a new buffer with `incoming` appended. A number is one point, an f64[] is one point per plot,
 * a waveform adds all its samples at t0 + k*dt. The oldest points drop past `history`. Anything else is ignored.
 */
export function appendHistory(buf: HistoryBuffer, incoming: unknown, history: number, opts: AppendOptions = {}): HistoryBuffer {
  // The engine batches chart writes as { append: [...] } (16 ms coalescing); each one is a point, in order.
  if (incoming && typeof incoming === 'object' && Array.isArray((incoming as { append?: unknown }).append)) {
    let out = buf;
    for (const v of (incoming as { append: unknown[] }).append) out = appendHistory(out, v, history, opts);
    return out;
  }
  const cap = Math.max(1, Math.floor(history));
  let xs: number[];
  let rows: number[][];
  if (typeof incoming === 'number') {
    xs = [opts.nowSec ?? nextX(buf)];
    rows = [[incoming]];
  } else if (isNumArray(incoming)) {
    xs = [opts.nowSec ?? nextX(buf)];
    rows = incoming.map((n) => [n]);
  } else if (isWaveform(incoming)) {
    const t0 = (incoming.t0 - (opts.runStartMs ?? 0)) / 1000;
    xs = incoming.y.map((_, k) => t0 + k * incoming.dt);
    rows = [incoming.y.slice()];
  } else {
    return buf;
  }
  const x = buf.x.concat(xs);
  const plots = Math.max(buf.ys.length, rows.length);
  const ys: number[][] = [];
  for (let p = 0; p < plots; p++) {
    const old = buf.ys[p] ?? new Array<number>(buf.x.length).fill(NaN);
    ys.push(old.concat(rows[p] ?? new Array<number>(xs.length).fill(NaN)));
  }
  const drop = Math.max(0, x.length - cap);
  return drop === 0 ? { x, ys } : { x: x.slice(drop), ys: ys.map((r) => r.slice(drop)) };
}

function nextX(buf: HistoryBuffer): number {
  return buf.x.length ? buf.x[buf.x.length - 1] + 1 : 0;
}

/** The data a `graph` or `xyGraph` shows for its current value. Each write replaces the last one. */
export function graphData(kind: 'graph' | 'xyGraph', value: unknown): HistoryBuffer {
  if (kind === 'xyGraph') {
    if (typeof value === 'object' && value !== null) {
      const r = value as Record<string, unknown>;
      if (isNumArray(r['x']) && isNumArray(r['y'])) return { x: r['x'].slice(), ys: [r['y'].slice()] };
    }
    return emptyHistory();
  }
  if (isWaveform(value)) return { x: value.y.map((_, k) => k * value.dt), ys: [value.y.slice()] };
  if (isNumArray(value)) return { x: value.map((_, k) => k), ys: [value.slice()] };
  if (Array.isArray(value) && value.length && value.every(isWaveform)) {
    const wfs = value as WaveformLike[];
    const n = Math.max(...wfs.map((w) => w.y.length));
    const dt = wfs[0].dt;
    return { x: Array.from({ length: n }, (_, k) => k * dt), ys: wfs.map((w) => w.y.slice()) };
  }
  if (Array.isArray(value) && value.length && value.every(isNumArray)) {
    const rows = value as number[][];
    const n = Math.max(...rows.map((r) => r.length));
    return { x: Array.from({ length: n }, (_, k) => k), ys: rows.map((r) => r.slice()) };
  }
  return emptyHistory();
}

export interface ChartSeen { value: unknown; tick?: number; runId?: string | number }

/**
 * I7: what a chart does with a new (value, tick, runId). With a tick, it appends once per tick: another item's
 * write, or the run's final values arriving with no new write, append nothing. A new run id clears the history;
 * the run ending keeps it (the shell passes the last run's id until the next run starts).
 */
export function chartStep(prev: ChartSeen | null, next: ChartSeen): 'skip' | 'append' | 'reset' {
  if (!prev || prev.runId !== next.runId) return 'reset';
  if (next.tick !== undefined || prev.tick !== undefined) return next.tick === prev.tick ? 'skip' : 'append';
  return next.value === prev.value ? 'skip' : 'append';
}

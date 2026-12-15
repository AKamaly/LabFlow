// Time-domain measurements: histogram, rise time, frequency and duty cycle.

function range(title: string, y: ArrayLike<number>): { lo: number; hi: number } {
  if (y.length === 0) throw new Error(`${title}: the signal is empty.`);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < y.length; i++) {
    lo = Math.min(lo, y[i]);
    hi = Math.max(hi, y[i]);
  }
  return { lo, hi };
}

/** Counts per bin. With no limits given, the bins span the data; the top value falls in the last bin. */
export function histogram(y: ArrayLike<number>, bins: number, min?: number, max?: number): { counts: number[]; centers: number[] } {
  const title = 'Histogram';
  if (!Number.isInteger(bins) || bins < 1) throw new Error(`${title}: needs at least 1 bin, as a whole number.`);
  let lo = min;
  let hi = max;
  if (lo === undefined || hi === undefined) {
    const r = y.length ? range(title, y) : { lo: 0, hi: 1 };
    lo ??= r.lo;
    hi ??= r.hi;
  }
  if (hi < lo) throw new Error(`${title}: the maximum must not be below the minimum.`);
  if (hi === lo) {
    lo -= 0.5;
    hi += 0.5;
  }
  const width = (hi - lo) / bins;
  const counts = new Array<number>(bins).fill(0);
  for (let i = 0; i < y.length; i++) {
    const v = y[i];
    if (!(v >= lo && v <= hi)) continue;
    counts[v === hi ? bins - 1 : Math.min(bins - 1, Math.floor((v - lo) / width))]++;
  }
  return { counts, centers: counts.map((_, i) => lo! + (i + 0.5) * width) };
}

const crossAt = (y: ArrayLike<number>, i: number, level: number) => i - 1 + (level - y[i - 1]) / (y[i] - y[i - 1]);

/**
 * Time for the first rising edge to go from lowPct to highPct of the signal's range (seconds).
 * The low crossing used is the last one before the high crossing.
 */
export function riseTime(y: ArrayLike<number>, dt: number, lowPct: number, highPct: number): number {
  const title = 'Rise Time';
  if (!(lowPct >= 0 && highPct <= 100 && lowPct < highPct)) throw new Error(`${title}: the levels must satisfy 0 <= low < high <= 100 percent.`);
  const { lo, hi } = range(title, y);
  const span = hi - lo;
  const l = lo + (span * lowPct) / 100;
  const h = lo + (span * highPct) / 100;
  if (span > 0) {
    for (let j = 1; j < y.length; j++) {
      if (!(y[j - 1] < h && y[j] >= h)) continue;
      for (let i = j; i >= 1; i--) {
        if (y[i - 1] < l && y[i] >= l) return (crossAt(y, j, h) - crossAt(y, i, l)) * dt;
      }
      break;
    }
  }
  throw new Error(`${title}: no rising edge from ${lowPct}% to ${highPct}% was found.`);
}

/** Rising and falling crossings of the mid level, with 10% of the range as hysteresis. In fractional samples. */
function crossings(title: string, y: ArrayLike<number>): { rising: number[]; falling: number[] } {
  const { lo, hi } = range(title, y);
  const mid = (lo + hi) / 2;
  const band = (hi - lo) * 0.05;
  const rising: number[] = [];
  const falling: number[] = [];
  let state: 'low' | 'high' | null = null;
  for (let i = 0; i < y.length; i++) {
    if (y[i] < mid - band) {
      if (state === 'high' && i > 0) falling.push(lastCross(y, i, mid, false));
      state = 'low';
    } else if (y[i] > mid + band) {
      if (state === 'low' && i > 0) rising.push(lastCross(y, i, mid, true));
      state = 'high';
    }
  }
  return { rising, falling };
}

/** The most recent crossing of `mid` at or before sample i, in the given direction. */
function lastCross(y: ArrayLike<number>, i: number, mid: number, up: boolean): number {
  for (let k = i; k >= 1; k--) {
    if (up ? y[k - 1] < mid && y[k] >= mid : y[k - 1] > mid && y[k] <= mid) return crossAt(y, k, mid);
  }
  return i;
}

/** Frequency from the mean spacing of rising mid-level crossings (Hz), and its period (s). */
export function frequency(y: ArrayLike<number>, dt: number): { frequency: number; period: number } {
  const title = 'Frequency';
  const { rising } = crossings(title, y);
  if (rising.length < 2) throw new Error(`${title}: needs at least two rising crossings of the mid level.`);
  const period = ((rising[rising.length - 1] - rising[0]) / (rising.length - 1)) * dt;
  return { frequency: 1 / period, period };
}

/** Percent of each whole period spent above the mid level, over all whole periods in the record. */
export function dutyCycle(y: ArrayLike<number>): number {
  const title = 'Duty Cycle';
  const { rising, falling } = crossings(title, y);
  if (rising.length < 2) throw new Error(`${title}: needs at least two rising crossings of the mid level.`);
  let high = 0;
  for (let r = 0; r < rising.length - 1; r++) {
    const fall = falling.find((f) => f > rising[r] && f < rising[r + 1]);
    if (fall !== undefined) high += fall - rising[r];
  }
  return (100 * high) / (rising[rising.length - 1] - rising[0]);
}

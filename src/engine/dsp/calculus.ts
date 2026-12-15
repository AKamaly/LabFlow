// Calculus and resampling on uniformly sampled data.

/** Running trapezoid integral, starting at 0. */
export function integrate(y: ArrayLike<number>, dt: number): number[] {
  const out: number[] = [];
  let s = 0;
  for (let i = 0; i < y.length; i++) {
    if (i > 0) s += ((y[i - 1] + y[i]) / 2) * dt;
    out.push(s);
  }
  return out;
}

/** Central differences inside, one-sided differences at the ends. A single sample gives 0. */
export function derivative(y: ArrayLike<number>, dt: number): number[] {
  const n = y.length;
  if (n < 2) return n ? [0] : [];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) out.push((y[1] - y[0]) / dt);
    else if (i === n - 1) out.push((y[n - 1] - y[n - 2]) / dt);
    else out.push((y[i + 1] - y[i - 1]) / (2 * dt));
  }
  return out;
}

export type InterpMethod = 'linear' | 'spline';

/** Natural cubic spline second derivatives. */
function splineM(x: ArrayLike<number>, y: ArrayLike<number>): number[] {
  const n = x.length;
  const m = new Array<number>(n).fill(0);
  if (n < 3) return m;
  const a = new Array<number>(n).fill(0);
  const b = new Array<number>(n).fill(0);
  const c = new Array<number>(n).fill(0);
  const d = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const h0 = x[i] - x[i - 1];
    const h1 = x[i + 1] - x[i];
    a[i] = h0;
    b[i] = 2 * (h0 + h1);
    c[i] = h1;
    d[i] = 6 * ((y[i + 1] - y[i]) / h1 - (y[i] - y[i - 1]) / h0);
  }
  // Thomas algorithm on rows 1..n-2 with m[0] = m[n-1] = 0.
  for (let i = 2; i < n - 1; i++) {
    const w = a[i] / b[i - 1];
    b[i] -= w * c[i - 1];
    d[i] -= w * d[i - 1];
  }
  for (let i = n - 2; i >= 1; i--) m[i] = (d[i] - c[i] * m[i + 1]) / b[i];
  return m;
}

/** Interpolates y(x) at each query point. Queries outside the data range give NaN. */
export function interpolate(x: ArrayLike<number>, y: ArrayLike<number>, xi: ArrayLike<number>, method: InterpMethod): number[] {
  const title = 'Interpolate';
  if (x.length !== y.length) throw new Error(`${title}: x and y must be the same length (got ${x.length} and ${y.length}).`);
  if (x.length < 2) throw new Error(`${title}: needs at least 2 points.`);
  for (let i = 1; i < x.length; i++) if (!(x[i] > x[i - 1])) throw new Error(`${title}: x values must be strictly increasing.`);
  const n = x.length;
  const m = method === 'spline' ? splineM(x, y) : null;
  const out: number[] = [];
  for (let q = 0; q < xi.length; q++) {
    const v = xi[q];
    if (!(v >= x[0] && v <= x[n - 1])) {
      out.push(NaN);
      continue;
    }
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (x[mid] <= v) lo = mid;
      else hi = mid;
    }
    const h = x[hi] - x[lo];
    const t = (v - x[lo]) / h;
    if (!m) out.push(y[lo] + t * (y[hi] - y[lo]));
    else {
      const A = 1 - t;
      out.push(A * y[lo] + t * y[hi] + ((A ** 3 - A) * m[lo] + (t ** 3 - t) * m[hi]) * (h * h) / 6);
    }
  }
  return out;
}

/** Resamples uniformly sampled y (spacing dt) to spacing newDt over the same span. */
export function resample(y: ArrayLike<number>, dt: number, newDt: number, method: InterpMethod): number[] {
  const title = 'Resample';
  if (!(newDt > 0) || !Number.isFinite(newDt)) throw new Error(`${title}: the new dt must be a positive number of seconds.`);
  if (!(dt > 0) || !Number.isFinite(dt)) throw new Error(`${title}: dt must be a positive number of seconds.`);
  if (y.length < 2) return Array.from(y);
  const x = Array.from({ length: y.length }, (_, i) => i * dt);
  const end = x[x.length - 1];
  const count = Math.floor(end / newDt + 1e-9) + 1;
  const xi = Array.from({ length: count }, (_, j) => Math.min(j * newDt, end));
  return interpolate(x, y, xi, method);
}

// Curve fitting: straight line, polynomial (Householder QR least squares) and exponential (Levenberg-Marquardt).

function checkXY(title: string, x: ArrayLike<number>, y: ArrayLike<number>, min: number): void {
  if (x.length !== y.length) throw new Error(`${title}: x and y must be the same length (got ${x.length} and ${y.length}).`);
  if (y.length < min) throw new Error(`${title}: needs at least ${min} points, got ${y.length}.`);
}

/** Coefficient of determination of a fit. A constant y fitted exactly gives 1. */
export function rSquared(y: ArrayLike<number>, fitted: ArrayLike<number>): number {
  let mean = 0;
  for (let i = 0; i < y.length; i++) mean += y[i];
  mean /= y.length;
  let ssr = 0;
  let sst = 0;
  for (let i = 0; i < y.length; i++) {
    ssr += (y[i] - fitted[i]) ** 2;
    sst += (y[i] - mean) ** 2;
  }
  if (sst === 0) return ssr === 0 ? 1 : 0;
  return 1 - ssr / sst;
}

export function fitLinear(x: ArrayLike<number>, y: ArrayLike<number>): { slope: number; intercept: number; r2: number; fitted: number[] } {
  const title = 'Linear Fit';
  checkXY(title, x, y, 2);
  const n = x.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (x[i] - mx) ** 2;
    sxy += (x[i] - mx) * (y[i] - my);
  }
  if (sxx === 0) throw new Error(`${title}: the x values must not all be equal.`);
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const fitted = Array.from({ length: n }, (_, i) => intercept + slope * x[i]);
  return { slope, intercept, r2: rSquared(y, fitted), fitted };
}

/** Least squares solution of A c = b by Householder QR. A is row-major m x n with m >= n. */
export function leastSquares(a: number[][], b: number[]): number[] {
  const m = a.length;
  const n = a[0].length;
  const r = a.map((row) => [...row]);
  const q = [...b];
  for (let k = 0; k < n; k++) {
    let norm = 0;
    for (let i = k; i < m; i++) norm += r[i][k] ** 2;
    norm = Math.sqrt(norm);
    if (norm === 0) throw new Error('The fit is singular: the x values do not support this many coefficients.');
    const alpha = r[k][k] > 0 ? -norm : norm;
    const v = new Array<number>(m).fill(0);
    v[k] = r[k][k] - alpha;
    for (let i = k + 1; i < m; i++) v[i] = r[i][k];
    let vv = 0;
    for (let i = k; i < m; i++) vv += v[i] * v[i];
    if (vv === 0) continue;
    for (let j = k; j < n; j++) {
      let s = 0;
      for (let i = k; i < m; i++) s += v[i] * r[i][j];
      const f = (2 * s) / vv;
      for (let i = k; i < m; i++) r[i][j] -= f * v[i];
    }
    let s = 0;
    for (let i = k; i < m; i++) s += v[i] * q[i];
    const f = (2 * s) / vv;
    for (let i = k; i < m; i++) q[i] -= f * v[i];
  }
  const c = new Array<number>(n).fill(0);
  for (let k = n - 1; k >= 0; k--) {
    let s = q[k];
    for (let j = k + 1; j < n; j++) s -= r[k][j] * c[j];
    if (Math.abs(r[k][k]) < 1e-300) throw new Error('The fit is singular: the x values do not support this many coefficients.');
    c[k] = s / r[k][k];
  }
  return c;
}

/** Polynomial fit. Coefficients are in rising powers: c0 + c1 x + c2 x^2 + ... */
export function fitPoly(x: ArrayLike<number>, y: ArrayLike<number>, order: number): { coefficients: number[]; r2: number; fitted: number[] } {
  const title = 'Polynomial Fit';
  if (!Number.isInteger(order) || order < 0 || order > 10) throw new Error(`${title}: order must be a whole number from 0 to 10.`);
  checkXY(title, x, y, order + 1);
  const n = x.length;
  // Scale x to [-1, 1] for conditioning, then expand the coefficients back.
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    lo = Math.min(lo, x[i]);
    hi = Math.max(hi, x[i]);
  }
  const mid = (lo + hi) / 2;
  const half = (hi - lo) / 2 || 1;
  const rows = Array.from({ length: n }, (_, i) => {
    const u = (x[i] - mid) / half;
    return Array.from({ length: order + 1 }, (_, p) => u ** p);
  });
  let scaled: number[];
  try {
    scaled = leastSquares(rows, Array.from(y));
  } catch {
    throw new Error(`${title}: the x values have too few distinct points for order ${order}.`);
  }
  // p(x) = sum_k s_k ((x - mid)/half)^k; expand with the binomial theorem.
  const coefficients = new Array<number>(order + 1).fill(0);
  for (let k = 0; k <= order; k++) {
    let binom = 1;
    for (let j = 0; j <= k; j++) {
      coefficients[j] += (scaled[k] / half ** k) * binom * (-mid) ** (k - j);
      binom = (binom * (k - j)) / (j + 1);
    }
  }
  const fitted = Array.from({ length: n }, (_, i) => coefficients.reduceRight((acc, c) => acc * x[i] + c, 0));
  return { coefficients, r2: rSquared(y, fitted), fitted };
}

/** Fits y = amplitude * e^(rate * x). Starts from a log-linear fit, then refines by Levenberg-Marquardt. */
export function fitExp(x: ArrayLike<number>, y: ArrayLike<number>): { amplitude: number; rate: number; r2: number; fitted: number[] } {
  const title = 'Exponential Fit';
  checkXY(title, x, y, 2);
  const n = x.length;
  const pos = Array.from(y).filter((v) => v > 0).length;
  const neg = Array.from(y).filter((v) => v < 0).length;
  const sign = pos >= neg ? 1 : -1;
  const xs: number[] = [];
  const ls: number[] = [];
  for (let i = 0; i < n; i++) {
    if (sign * y[i] > 0) {
      xs.push(x[i]);
      ls.push(Math.log(sign * y[i]));
    }
  }
  let amp = sign;
  let rate = 0;
  if (xs.length >= 2 && new Set(xs).size >= 2) {
    const l = fitLinear(xs, ls);
    amp = sign * Math.exp(l.intercept);
    rate = l.slope;
  } else if (xs.length) amp = sign * Math.exp(ls[0]);
  const sse = (a: number, b: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += (y[i] - a * Math.exp(b * x[i])) ** 2;
    return s;
  };
  let err = sse(amp, rate);
  let lambda = 1e-3;
  for (let iter = 0; iter < 200 && err > 0; iter++) {
    let jaa = 0;
    let jab = 0;
    let jbb = 0;
    let ga = 0;
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const e = Math.exp(rate * x[i]);
      const da = e;
      const db = amp * x[i] * e;
      const r = y[i] - amp * e;
      jaa += da * da;
      jab += da * db;
      jbb += db * db;
      ga += da * r;
      gb += db * r;
    }
    let improved = false;
    for (let tries = 0; tries < 30; tries++) {
      const a11 = jaa * (1 + lambda);
      const a22 = jbb * (1 + lambda);
      const det = a11 * a22 - jab * jab;
      if (!Number.isFinite(det) || det === 0) break;
      const dA = (ga * a22 - gb * jab) / det;
      const dB = (a11 * gb - jab * ga) / det;
      const next = sse(amp + dA, rate + dB);
      if (Number.isFinite(next) && next < err) {
        const rel = (err - next) / err;
        amp += dA;
        rate += dB;
        err = next;
        lambda = Math.max(lambda / 10, 1e-12);
        improved = rel > 1e-14;
        break;
      }
      lambda *= 10;
    }
    if (!improved) break;
  }
  const fitted = Array.from({ length: n }, (_, i) => amp * Math.exp(rate * x[i]));
  return { amplitude: amp, rate, r2: rSquared(y, fitted), fitted };
}

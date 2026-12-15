// Dense real linear algebra on row-major 2D lists: product, LU with partial pivoting, inverse, determinant,
// solving A x = b, and the dot product. Our own implementation; sizes are checked with plain messages.

export type Matrix = number[][];

/** Checks a 2D list is rectangular and gives its size. */
export function shape(a: unknown, who: string, what = 'matrix'): { rows: number; cols: number; m: Matrix } {
  if (!Array.isArray(a)) throw new Error(`${who}: the ${what} must be a 2D list.`);
  const m = (a as unknown[]).map((row, i) => {
    if (!Array.isArray(row)) throw new Error(`${who}: the ${what} must be a 2D list (row ${i} is not a list).`);
    return row.map(Number);
  });
  const cols = m.length ? m[0].length : 0;
  m.forEach((row, i) => {
    if (row.length !== cols) throw new Error(`${who}: the ${what} is not rectangular (row ${i} has ${row.length} values, row 0 has ${cols}).`);
  });
  return { rows: m.length, cols, m };
}

/** A times B. */
export function matMul(a: Matrix, b: Matrix, who = 'Matrix Multiply'): Matrix {
  const n = a.length;
  const k = n ? a[0].length : 0;
  const kb = b.length;
  const p = kb ? b[0].length : 0;
  if (k !== kb) throw new Error(`${who}: A has ${k} columns but B has ${kb} rows; they must match.`);
  const out: Matrix = [];
  for (let i = 0; i < n; i++) {
    const row = new Array<number>(p).fill(0);
    for (let j = 0; j < k; j++) {
      const aij = a[i][j];
      if (aij === 0) continue;
      const bj = b[j];
      for (let c = 0; c < p; c++) row[c] += aij * bj[c];
    }
    out.push(row);
  }
  return out;
}

export const transpose = (a: Matrix): Matrix => (a.length ? a[0].map((_, c) => a.map((row) => row[c])) : []);

interface Lu { lu: Matrix; perm: number[]; sign: number; singular: boolean }

/** LU factorisation with partial pivoting (Doolittle, in place on a copy). */
export function luDecompose(a: Matrix): Lu {
  const n = a.length;
  const lu = a.map((r) => [...r]);
  const perm = Array.from({ length: n }, (_, i) => i);
  let sign = 1;
  let singular = false;
  let scale = 0;
  for (const r of a) for (const v of r) scale = Math.max(scale, Math.abs(v));
  const tiny = scale * n * Number.EPSILON;
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(lu[i][k]) > Math.abs(lu[p][k])) p = i;
    if (Math.abs(lu[p][k]) <= tiny) {
      singular = true;
      continue;
    }
    if (p !== k) {
      [lu[p], lu[k]] = [lu[k], lu[p]];
      [perm[p], perm[k]] = [perm[k], perm[p]];
      sign = -sign;
    }
    for (let i = k + 1; i < n; i++) {
      const f = (lu[i][k] /= lu[k][k]);
      if (f === 0) continue;
      for (let j = k + 1; j < n; j++) lu[i][j] -= f * lu[k][j];
    }
  }
  return { lu, perm, sign, singular };
}

function square(a: Matrix, who: string): number {
  const n = a.length;
  if (a.some((r) => r.length !== n)) throw new Error(`${who}: the matrix must be square, got ${n} x ${n ? a[0].length : 0}.`);
  return n;
}

export function determinant(a: Matrix, who = 'Determinant'): number {
  const n = square(a, who);
  if (!n) return 1;
  const { lu, sign, singular } = luDecompose(a);
  if (singular) return 0;
  let d = sign;
  for (let i = 0; i < n; i++) d *= lu[i][i];
  return d;
}

function luSolve({ lu, perm }: Lu, b: number[]): number[] {
  const n = lu.length;
  const x = perm.map((p) => b[p]);
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) x[i] -= lu[i][j] * x[j];
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < n; j++) x[i] -= lu[i][j] * x[j];
    x[i] /= lu[i][i];
  }
  return x;
}

export function inverse(a: Matrix, who = 'Inverse Matrix'): Matrix {
  const n = square(a, who);
  const f = luDecompose(a);
  if (f.singular) throw new Error(`${who}: the matrix is singular (its determinant is 0), so it has no inverse.`);
  const cols: number[][] = [];
  for (let c = 0; c < n; c++) cols.push(luSolve(f, Array.from({ length: n }, (_, i) => (i === c ? 1 : 0))));
  return transpose(cols);
}

/** Solves A x = b for a square A. */
export function solve(a: Matrix, b: number[], who = 'Solve Linear Equations'): number[] {
  const n = square(a, who);
  if (b.length !== n) throw new Error(`${who}: A has ${n} rows but b has ${b.length} values; they must match.`);
  const f = luDecompose(a);
  if (f.singular) throw new Error(`${who}: the matrix is singular, so the equations have no single solution.`);
  return luSolve(f, b);
}

export function dot(x: ArrayLike<number>, y: ArrayLike<number>, who = 'Dot Product'): number {
  if (x.length !== y.length) throw new Error(`${who}: the lists have ${x.length} and ${y.length} values; they must match.`);
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * y[i];
  return s;
}

// Discrete transfer functions and a first-order plant for closed-loop simulation without hardware.

export interface TfState { u: number[]; y: number[] }
export const newTfState = (): TfState => ({ u: [], y: [] });

/**
 * One step of H(z) = num(z) / den(z), coefficients in descending powers of z. A shorter num is padded with
 * leading zeros (a delay), so the difference equation is a0 y[k] = sum b_i u[k-i] - sum_{i>=1} a_i y[k-i].
 */
export function tfStep(num: number[], den: number[], st: TfState, u: number): number {
  const title = 'Transfer Function';
  if (!num.length) throw new Error(`${title}: num needs at least one coefficient.`);
  if (!den.length || den[0] === 0) throw new Error(`${title}: the first den coefficient must not be 0.`);
  if (num.length > den.length) throw new Error(`${title}: num has a higher order than den, so the system is not causal.`);
  const b = [...new Array(den.length - num.length).fill(0), ...num];
  st.u.unshift(u);
  st.u.length = den.length;
  let acc = 0;
  for (let i = 0; i < b.length; i++) acc += b[i] * (st.u[i] ?? 0);
  for (let i = 1; i < den.length; i++) acc -= den[i] * (st.y[i - 1] ?? 0);
  const y = acc / den[0];
  st.y.unshift(y);
  st.y.length = Math.max(0, den.length - 1);
  return y;
}

/** First-order plant K/(tau s + 1) held at input u for dt (exact zero-order-hold step). tau 0 follows K u at once. */
export function plant1Step(y: number, u: number, K: number, tau: number, dt: number): number {
  if (tau <= 0) return K * u;
  const a = Math.exp(-dt / tau);
  return a * y + K * (1 - a) * u;
}

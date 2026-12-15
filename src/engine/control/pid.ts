// Discrete PID in parallel form: u = kp e + I + D, with I += ki e dt and D = -kd d(measured)/dt.
// Derivative on measurement avoids a kick when the setpoint steps. Anti-windup is conditional integration:
// the integral is not advanced when that would push a saturated output further past its limit.

export interface PidState { integral: number; prevMeasured: number | null }
export interface PidParams { kp: number; ki: number; kd: number; dt: number; outMin: number; outMax: number }

export const newPidState = (): PidState => ({ integral: 0, prevMeasured: null });

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function pidStep(st: PidState, setpoint: number, measured: number, p: PidParams): number {
  const e = setpoint - measured;
  const prop = p.kp * e;
  const deriv = st.prevMeasured === null ? 0 : (-p.kd * (measured - st.prevMeasured)) / p.dt;
  st.prevMeasured = measured;
  const step = p.ki * e * p.dt;
  const trial = prop + st.integral + step + deriv;
  const windsUp = (trial > p.outMax && step > 0) || (trial < p.outMin && step < 0);
  if (!windsUp) st.integral += step;
  // Keep the integral itself inside the output range, so a gain change cannot leave it parked far outside.
  st.integral = clamp(st.integral, Math.min(p.outMin, 0), Math.max(p.outMax, 0));
  return clamp(prop + st.integral + deriv, p.outMin, p.outMax);
}

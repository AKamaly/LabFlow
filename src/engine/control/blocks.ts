// Small stateful control blocks: setpoint ramp, rate limiter, first-order low-pass, on/off with hysteresis.

/** Moves `value` toward `target` by at most rate * dt. */
export function rampStep(value: number, target: number, rate: number, dt: number): number {
  const max = Math.abs(rate) * dt;
  return value + Math.max(-max, Math.min(max, target - value));
}

/** Follows x, rising at most `rise` units/s and falling at most `fall` units/s. */
export function rateLimitStep(prev: number, x: number, rise: number, fall: number, dt: number): number {
  return prev + Math.max(-Math.abs(fall) * dt, Math.min(Math.abs(rise) * dt, x - prev));
}

/** One step of a first-order lag with time constant tau (exact for a held input). */
export function lowPass1Step(prev: number, x: number, tau: number, dt: number): number {
  if (tau <= 0) return x;
  return prev + (1 - Math.exp(-dt / tau)) * (x - prev);
}

/** Heating turns on below setpoint - h/2 and off above setpoint + h/2; cooling is the mirror. Inside the band it holds. */
export function onOffStep(on: boolean, measured: number, setpoint: number, hysteresis: number, action: 'heat' | 'cool'): boolean {
  const h = Math.abs(hysteresis) / 2;
  if (action === 'heat') {
    if (measured < setpoint - h) return true;
    if (measured > setpoint + h) return false;
  } else {
    if (measured > setpoint + h) return true;
    if (measured < setpoint - h) return false;
  }
  return on;
}

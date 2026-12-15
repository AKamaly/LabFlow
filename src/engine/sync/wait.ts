// Abort-aware waiting for the sync objects: a condition that wakes every waiter, and a wait-until-ready loop
// with a timeout on the run clock.
import { abortError, type Clock } from '../clock';

/** Every waiter re-checks its own condition after notifyAll(). */
export class Cond {
  private waiters = new Set<() => void>();

  notifyAll(): void {
    const ws = [...this.waiters];
    this.waiters.clear();
    for (const w of ws) w();
  }

  get size(): number {
    return this.waiters.size;
  }

  /** Resolves true when notified, false when `ms` passes first (ms < 0 waits forever). Rejects on abort. */
  wait(ms: number, signal: AbortSignal, clock: Clock): Promise<boolean> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError(signal));
        return;
      }
      const timer = new AbortController();
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        this.waiters.delete(wake);
        signal.removeEventListener('abort', onAbort);
        timer.abort();
        fn();
      };
      const onAbort = () => finish(() => reject(abortError(signal)));
      const wake = () => finish(() => resolve(true));
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.add(wake);
      if (ms >= 0 && Number.isFinite(ms)) {
        clock.sleep(ms, timer.signal).then(() => finish(() => resolve(false)), () => {});
      }
    });
  }
}

/**
 * Waits until `check` returns a box, re-checking on every notify. `timeoutMs` < 0 waits forever; 0 checks once.
 * Returns null on timeout. `check` may throw (a released object), which rejects the wait.
 */
export async function waitUntil<R>(cond: Cond, check: () => { v: R } | null, timeoutMs: number, signal: AbortSignal,
  clock: Clock): Promise<{ v: R } | null> {
  if (signal.aborted) throw abortError(signal);
  const first = check();
  if (first) return first;
  if (timeoutMs === 0) return null;
  const forever = !(timeoutMs > 0) || !Number.isFinite(timeoutMs);
  const deadline = forever ? Infinity : clock.now() + timeoutMs;
  for (;;) {
    const remaining = forever ? -1 : deadline - clock.now();
    if (!forever && remaining <= 0) return check();
    const notified = await cond.wait(remaining, signal, clock);
    const r = check();
    if (r) return r;
    if (!notified) return null;
  }
}

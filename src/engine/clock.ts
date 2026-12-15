// Clocks for the engine. realClock uses wall time; FakeClock is driven by tests with advance().

export interface Clock { now(): number; sleep(ms: number, signal: AbortSignal): Promise<void> }

export function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error && reason.name === 'AbortError') return reason;
  return new DOMException('The run was aborted.', 'AbortError');
}

/** The longest delay setTimeout honours; anything longer fires after about 1 ms (Minor 3). */
export const MAX_TIMER_MS = 2 ** 31 - 1;

export const realClock: Clock = {
  now: () => Date.now(),
  sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError(signal));
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = () => {
        if (timer !== undefined) clearTimeout(timer);
        reject(abortError(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      if (ms === Infinity) return;   // waits forever: only an abort ends it
      // Long waits run as a chain of timers no longer than MAX_TIMER_MS, each re-armed for what is left.
      const due = Date.now() + (Number.isNaN(ms) ? 0 : Math.max(0, ms));
      const arm = (): void => {
        const left = due - Date.now();
        if (left > MAX_TIMER_MS) {
          timer = setTimeout(arm, MAX_TIMER_MS);
          return;
        }
        timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        }, Math.max(0, left));
      };
      arm();
    });
  },
};

interface Timer { due: number; seq: number; resolve(): void }

const DRAIN_MS = 5;
const immediate = () => new Promise<void>((r) => setImmediate(r));
const pendingImmediates = (): boolean => {
  const info = (process as { getActiveResourcesInfo?: () => string[] }).getActiveResourcesInfo;
  return info ? info.call(process).includes('Immediate') : true;
};

/**
 * Lets the code under test run until it is quiet: every pending setImmediate (the engine yields with them) and the
 * microtasks they start. It used to wait for a setTimeout(0), which is about 1 ms on the Mac and Linux but one
 * system timer tick (about 15.6 ms) on Windows, so a long FakeClock run took seconds there. Quiet means no immediate
 * pending on two rounds in a row (the second round flushes microtasks queued after the first check). A loop that
 * yields forever stops the drain after DRAIN_MS of real time, about what the old setTimeout(0) allowed.
 */
async function tick(): Promise<void> {
  if (typeof setImmediate !== 'function' || typeof process === 'undefined') {
    await new Promise<void>((r) => setTimeout(r, 0));
    return;
  }
  const until = Date.now() + DRAIN_MS;
  let quiet = 0;
  while (quiet < 2 && Date.now() < until) {
    await immediate();
    quiet = pendingImmediates() ? 0 : quiet + 1;
  }
}

/** A clock that only moves when a test calls advance(). Starts at 0. */
export class FakeClock implements Clock {
  private t: number;
  private seq = 0;
  private timers: Timer[] = [];

  constructor(start = 0) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError(signal));
        return;
      }
      const timer: Timer = {
        due: this.t + Math.max(0, ms),
        seq: this.seq++,
        resolve: () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
      };
      const onAbort = () => {
        this.timers = this.timers.filter((x) => x !== timer);
        reject(abortError(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.timers.push(timer);
    });
  }

  /** Moves time forward by ms, firing due sleeps in time order and letting their callbacks run. */
  async advance(ms: number): Promise<void> {
    const target = this.t + ms;
    for (;;) {
      await tick();
      const due = this.timers.filter((x) => x.due <= target).sort((a, b) => a.due - b.due || a.seq - b.seq)[0];
      if (!due) break;
      this.timers = this.timers.filter((x) => x !== due);
      this.t = due.due;
      due.resolve();
    }
    this.t = target;
    await tick();
  }

  /** Number of sleeps still waiting. */
  pending(): number {
    return this.timers.length;
  }
}

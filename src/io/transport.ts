// The byte-stream side of every transport: a receive buffer that answers terminated reads,
// with a timeout, and that fails at once when the transport closes.
export type { ResourceAddress, SessionOpts, Transport } from './contracts';

/** A read that got no complete reply in time. The session pool turns it into the user-facing message. */
export class TimeoutError extends Error {
  override name = 'TimeoutError';
  constructor(message = 'No reply in time.') {
    super(message);
  }
}

/** The transport was closed (by close, abort or the peer) while an operation was pending. */
export class ClosedError extends Error {
  override name = 'ClosedError';
  constructor(message = 'The connection is closed.') {
    super(message);
  }
}

export const DEFAULT_TIMEOUT_MS = 5000;
export const DEFAULT_TERMINATION = '\n';

/** Strips the termination, and a carriage return before a line feed, from the end of a reply. */
export function stripTermination(text: string, termination: string): string {
  let out = termination && text.endsWith(termination) ? text.slice(0, -termination.length) : text;
  if (termination === '\n' && out.endsWith('\r')) out = out.slice(0, -1);
  return out;
}

interface Waiter {
  /** A terminated read, or (when `count` is set) a read of exactly that many bytes. */
  termination: string;
  count?: number;
  resolve(text: string): void;
  reject(err: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Collects received bytes and hands out one terminated message per read. Text is latin1 so every
 * byte survives. One read may be pending at a time; the session pool serialises callers.
 */
export class ReadBuffer {
  private buf = '';
  private waiter: Waiter | null = null;
  private failure: Error | null = null;

  push(chunk: Uint8Array | string): void {
    this.buf += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('latin1');
    this.settle();
  }

  /** Fails the pending read and every later read with `err`. */
  fail(err: Error): void {
    if (!this.failure) this.failure = err;
    const w = this.waiter;
    if (w) {
      this.waiter = null;
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  get failed(): boolean {
    return this.failure !== null;
  }

  clear(): void {
    this.buf = '';
  }

  read(opts: { timeoutMs: number; termination: string }): Promise<string> {
    return this.wait(opts.timeoutMs, opts.termination || DEFAULT_TERMINATION);
  }

  /** Exactly `count` bytes, whatever they hold. On timeout nothing is taken: the bytes that came stay buffered. */
  readBytes(count: number, opts: { timeoutMs: number }): Promise<string> {
    if (!Number.isInteger(count) || count < 0) return Promise.reject(new Error(`Cannot read ${count} bytes.`));
    return this.wait(opts.timeoutMs, '', count);
  }

  private wait(timeoutMs: number, termination: string, count?: number): Promise<string> {
    if (this.failure && !(count !== undefined && this.buf.length >= count)) return Promise.reject(this.failure);
    if (this.waiter) return Promise.reject(new Error('Another read is already waiting on this connection.'));
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiter === w) this.waiter = null;
        reject(new TimeoutError());
      }, Math.max(0, timeoutMs));
      const w: Waiter = { termination, count, resolve, reject, timer };
      this.waiter = w;
      this.settle();
    });
  }

  private settle(): void {
    const w = this.waiter;
    if (!w) return;
    if (w.count !== undefined) {
      if (this.buf.length < w.count) return;
      const bytes = this.buf.slice(0, w.count);
      this.buf = this.buf.slice(w.count);
      this.waiter = null;
      clearTimeout(w.timer);
      w.resolve(bytes);
      return;
    }
    const i = this.buf.indexOf(w.termination);
    if (i < 0) return;
    const msg = this.buf.slice(0, i + w.termination.length);
    this.buf = this.buf.slice(i + w.termination.length);
    this.waiter = null;
    clearTimeout(w.timer);
    w.resolve(stripTermination(msg, w.termination));
  }
}

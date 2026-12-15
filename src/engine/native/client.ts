// The engine side of the native host: starts host.mts as a child process, sends it requests, and turns
// a crash of that process into a plain error for the node that was calling. The next call starts a new host.
//
// The engine runs in an Electron utility process, which cannot make another utility process, so the host is
// a forked child: Electron's own binary with ELECTRON_RUN_AS_NODE=1, or plain Node under tests.
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HostRequestBody, HostResponse } from './protocol';

export interface NativeHostOptions {
  /** The host script. Defaults to out/main/native-host.js beside the bundle, or host.mts beside this source. */
  hostPath?: string;
  /** Defaults to process.execPath (Electron or Node). */
  execPath?: string;
  env?: NodeJS.ProcessEnv;
}

interface Pending { resolve(v: unknown): void; reject(e: Error): void; crashMessage: string; cleanup(): void }

const here = typeof __dirname === 'string' ? __dirname : dirname(fileURLToPath(import.meta.url));
/** The folder this module runs from (the source folder, or out/main in a build). */
export const moduleDir = here;

export function defaultHostPath(dir = here): string {
  // In a build this module is bundled into out/main/chunks/, one folder below native-host.js.
  for (const p of [join(dir, 'native-host.js'), join(dir, '..', 'native-host.js'), join(dir, 'host.mts')]) if (existsSync(p)) return p;
  throw new Error('The native host script is missing from this build.');
}

export function abortError(): Error {
  return new DOMException('The run was aborted.', 'AbortError');
}

export class NativeHost {
  private child: ChildProcess | undefined;
  private pending = new Map<number, Pending>();
  private seq = 0;
  private stderrTail = '';

  constructor(private readonly opts: NativeHostOptions = {}) {}

  /** The running host's pid, or undefined when none is running. */
  get pid(): number | undefined {
    return this.child?.pid;
  }

  /** Last lines the host wrote to stderr (for logs; never shown as a measured value). */
  get stderr(): string {
    return this.stderrTail;
  }

  private start(): ChildProcess {
    if (this.child) return this.child;
    const child = fork(this.opts.hostPath ?? defaultHostPath(), [], {
      execPath: this.opts.execPath ?? process.execPath,
      execArgv: [],
      env: { ...process.env, ...this.opts.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'json',
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (s: string) => {
      this.stderrTail = (this.stderrTail + s).slice(-4000);
    });
    child.on('message', (m) => this.onMessage(m as HostResponse));
    child.on('exit', () => this.onExit(child));
    child.on('error', () => this.onExit(child));
    this.child = child;
    return child;
  }

  private onMessage(m: HostResponse): void {
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    p.cleanup();
    if (m.ok) p.resolve(decodeSpecial(m.value));
    else p.reject(new Error(m.error));
    this.idle();
  }

  private onExit(child: ChildProcess): void {
    if (this.child !== child) return;
    this.child = undefined;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) {
      p.cleanup();
      p.reject(new Error(p.crashMessage));
    }
  }

  /** Lets the engine (or a test runner) exit while the host sits idle. */
  private idle(): void {
    if (this.pending.size || !this.child) return;
    this.child.unref();
    (this.child.channel as { unref?(): void } | undefined | null)?.unref?.();
  }

  private busy(child: ChildProcess): void {
    child.ref();
    (child.channel as { ref?(): void } | undefined | null)?.ref?.();
  }

  /**
   * Sends one request. If the host process dies before it answers, the promise rejects with crashMessage.
   * Abort kills the host (a native call cannot be interrupted any other way) and rejects with an AbortError.
   */
  request(body: HostRequestBody, { signal, crashMessage }: { signal?: AbortSignal; crashMessage: string }): Promise<unknown> {
    if (signal?.aborted) return Promise.reject(abortError());
    const child = this.start();
    this.busy(child);
    const id = ++this.seq;
    return new Promise<unknown>((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(abortError());
        this.kill(abortError);
      };
      const cleanup = () => signal?.removeEventListener('abort', onAbort);
      this.pending.set(id, { resolve, reject, crashMessage, cleanup });
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        child.send({ id, ...body });
      } catch (e) {
        this.pending.delete(id);
        cleanup();
        reject(new Error(crashMessage + ` (${(e as Error).message})`));
      }
    });
  }

  /**
   * Stops the host at once and forgets it, so the next request starts a fresh one. Calls still waiting fail
   * with `reason`, or with their own crash message.
   */
  kill(reason?: () => Error): void {
    const c = this.child;
    if (!c) return;
    this.child = undefined;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) {
      p.cleanup();
      p.reject(reason ? reason() : new Error(p.crashMessage));
    }
    c.kill('SIGKILL');
  }

  /** Stops the host and waits for it to be gone. */
  async dispose(): Promise<void> {
    const c = this.child;
    if (!c) return;
    const gone = new Promise<void>((r) => c.once('exit', () => r()));
    this.kill();
    await gone;
  }
}

/** JSON has no NaN or Infinity, so the host sends them as { $num: 'NaN' | 'Infinity' | '-Infinity' }. */
export function decodeSpecial(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decodeSpecial);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.$num === 'string' && Object.keys(o).length === 1) return Number(o.$num);
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) out[k] = decodeSpecial(x);
    return out;
  }
  return v;
}

let shared: NativeHost | undefined;
/** The host for native.call nodes, shared by every run in this engine process. */
export function nativeHost(): NativeHost {
  return (shared ??= new NativeHost());
}

// The real engine process: a utilityProcess with a capped V8 heap and piped output. Its stdout and
// stderr go to the diagnostics log, and an out-of-memory death is recognised so the run says so plainly instead of
// "stopped unexpectedly". EngineHost only sees the EngineChild interface, so it tests with a fake.
import { totalmem } from 'node:os';
import type { EngineChild, EngineExitInfo } from './engine-host';

/** The service name the engine runs under (Activity Monitor, child-process-gone details). */
export const ENGINE_SERVICE_NAME = 'LabFlow Engine';

/**
 * The engine's old-space heap cap in MB: half the machine's memory, at least 1024 and at most 4096. Dev and e2e may
 * set LABFLOW_ENGINE_HEAP_MB (pass `env` only when not packaged) to test the out-of-memory path with a small heap.
 */
export function engineHeapMb(o: { totalBytes?: number; env?: Record<string, string | undefined> } = {}): number {
  const forced = Number(o.env?.['LABFLOW_ENGINE_HEAP_MB']);
  if (Number.isInteger(forced) && forced >= 32 && forced <= 65536) return forced;
  const half = Math.floor((o.totalBytes ?? totalmem()) / (1024 * 1024) / 2);
  return Math.min(4096, Math.max(1024, half));
}

/**
 * The flag that caps the heap. A utilityProcess ignores a bare --max-old-space-size in execArgv (measured on
 * Electron 44: the heap limit stayed at the default); V8 reads it through --js-flags.
 */
export const heapArgs = (mb: number): string[] => [`--js-flags=--max-old-space-size=${mb}`];

/** True for the line V8 or Electron prints when a heap allocation fails. */
export const isOomText = (text: string): boolean => /heap out of memory|OOM error in V8|Reached heap limit/i.test(text);

/** The parts of an Electron UtilityProcess this module uses. */
export interface UtilityLike {
  postMessage(message: unknown, transfer?: unknown[]): void;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  kill(): boolean;
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
}

export interface EngineProcessOptions {
  /** Starts the process: utilityProcess.fork(entry, [], options). */
  fork(options: { serviceName: string; stdio: 'pipe'; execArgv: string[] }): UtilityLike;
  heapMb: number;
  /** Each line the engine prints, for the log. */
  log?: (level: 'info' | 'error', line: string) => void;
  /** Also echo the output to this process's own stdout and stderr (dev, e2e). */
  echo?: boolean;
  /** True when Electron reported the engine gone for lack of memory in the last moment (child-process-gone). */
  recentOomReport?: () => boolean;
  /** How long an exit waits for the rest of stderr (where the out-of-memory line is). Default 300 ms. */
  drainMs?: number;
}

/** Forks the engine and wraps it as an EngineChild whose exit carries `{ oom }`. */
export function forkEngineProcess(o: EngineProcessOptions): EngineChild {
  const child = o.fork({ serviceName: ENGINE_SERVICE_NAME, stdio: 'pipe', execArgv: heapArgs(o.heapMb) });
  let oom = false;
  let stderrEnded = !child.stderr;
  const onStderrEnd: (() => void)[] = [];
  const pipe = (stream: NodeJS.ReadableStream | null, level: 'info' | 'error', echo: NodeJS.WriteStream) => {
    if (!stream) return;
    let partial = '';
    stream.on('data', (chunk: Buffer | string) => {
      const text = partial + String(chunk);
      const lines = text.split('\n');
      partial = lines.pop() ?? '';
      for (const line of lines) emitLine(line, level);
      if (o.echo) echo.write(String(chunk));
    });
    stream.on('end', () => {
      if (partial) emitLine(partial, level);
      partial = '';
      if (stream === child.stderr) {
        stderrEnded = true;
        for (const cb of onStderrEnd.splice(0)) cb();
      }
    });
  };
  const emitLine = (line: string, level: 'info' | 'error') => {
    if (!line.trim()) return;
    if (isOomText(line)) oom = true;
    o.log?.(level, line);
  };
  pipe(child.stdout, 'info', process.stdout);
  pipe(child.stderr, 'error', process.stderr);

  const exitListeners: ((code: number, info?: EngineExitInfo) => void)[] = [];
  child.on('exit', (code) => {
    // stderr can still hold the out-of-memory line when 'exit' fires: wait for its end, briefly.
    const finish = () => {
      const info: EngineExitInfo = { oom: oom || (o.recentOomReport?.() ?? false) };
      for (const l of exitListeners) l(code, info);
    };
    if (stderrEnded) {
      finish();
      return;
    }
    let done = false;
    const once = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      finish();
    };
    const timer = setTimeout(once, o.drainMs ?? 300);
    onStderrEnd.push(once);
  });

  return {
    postMessage: (m, transfer) => child.postMessage(m, transfer),
    on(event: 'message' | 'exit', listener: (...args: never[]) => void) {
      if (event === 'exit') exitListeners.push(listener as (code: number, info?: EngineExitInfo) => void);
      else child.on('message', listener as (m: unknown) => void);
      return this;
    },
    kill: () => child.kill(),
  } as EngineChild;
}

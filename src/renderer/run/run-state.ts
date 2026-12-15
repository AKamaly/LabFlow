// Pure run-state rules for the run toolbar. The run store (run-store.ts) applies them.
import type { RunStatus } from '../../engine/contracts';
import type { CompileSummary } from '../../shared/ipc';

export type EngineRunState = 'idle' | 'running' | 'paused';
export type RunButtonState = 'broken' | 'ready' | 'running' | 'paused';

/**
 * What the Run button shows. A running or paused engine wins; otherwise Run is enabled only after a clean
 * compile (no compile yet counts as broken, so Run never starts on stale results).
 */
export function runState(compile: CompileSummary | null | undefined, engine: EngineRunState): RunButtonState {
  if (engine !== 'idle') return engine;
  return compile && compile.ok ? 'ready' : 'broken';
}

/** Run Continuously reruns on `ok` until Abort. Anything else (error, aborted, stopped) ends it. */
export function nextRunAction(run: { continuous: boolean; abortRequested: boolean }, status: RunStatus): 'rerun' | 'stop' {
  return run.continuous && !run.abortRequested && status === 'ok' ? 'rerun' : 'stop';
}

/**
 * An indicator event's value as the panel takes it. Charts arrive in batches `{ append: [...] }` and the chart
 * view appends every point; `last` is the newest single value (for probes and summaries).
 */
export function indicatorValue(v: unknown): { value: unknown; last: unknown } {
  if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray((v as { append?: unknown }).append)) {
    const a = (v as { append: unknown[] }).append;
    return { value: v, last: a[a.length - 1] };
  }
  return { value: v, last: v };
}

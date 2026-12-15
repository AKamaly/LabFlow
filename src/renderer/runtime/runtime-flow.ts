// What the runtime surface does next, as a pure rule: wait for a clean compile, start the run once, close
// the window when the run ends well, and stay open showing the error when it fails.
import type { RunStatus } from '../../engine/contracts';
import type { CompileSummary } from '../../shared/ipc';

export type RuntimeStep = 'wait' | 'start' | 'running' | 'close' | 'showError' | 'broken';

export function runtimeStep(o: { compile: CompileSummary | undefined; started: boolean; engine: 'idle' | 'running' | 'paused';
  lastStatus?: RunStatus }): RuntimeStep {
  if (!o.started) {
    if (!o.compile) return 'wait';
    return o.compile.ok ? 'start' : 'broken';
  }
  if (o.engine !== 'idle' || !o.lastStatus) return 'running';
  return o.lastStatus === 'error' ? 'showError' : 'close';
}

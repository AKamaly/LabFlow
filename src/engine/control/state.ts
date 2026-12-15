// Per node instance memory for stateful nodes (PID, plants, continuous filters).
import type { NodeContext } from '../registry';

/** The node's memory: NodeContext.state, one object per (program, callPath, node) for the whole run. */
export function nodeState(ctx: NodeContext): Record<string, unknown> {
  return ctx.state;
}

/** A typed slot in the node's memory, created on first use or when `reset` is set. */
export function slot<T>(ctx: NodeContext, key: string, init: () => T, reset = false): T {
  const s = nodeState(ctx);
  if (reset || !(key in s)) s[key] = init();
  return s[key] as T;
}

export function checkDt(title: string, dt: number): void {
  if (!(dt > 0) || !Number.isFinite(dt)) throw new Error(`${title}: dt must be a positive number of seconds.`);
}

// One call that releases everything a run may have left open: instrument sessions, Modbus clients,
// network streams and clients, and run-scoped handles (config files, data logs, databases).
// The scheduler calls it when a run ends, errors or aborts.
import { closeAllHandles, closeRunHandles } from '../engine/nodes/handles';
import { closeAllClients, closeRunClients } from './modbus/clients';
import { closeAllNet, closeRunNet } from './net/hub';

// Each closer takes the run id and closes only what that run opened (other runs may still be going, I4);
// with no run id it closes everything (app shutdown).
export interface RunClosers {
  modbus(runId?: string): Promise<void>;
  net(runId?: string): Promise<void>;
  /** Closes one run's handles, or every handle when no run id is given. */
  handles(runId?: string): Promise<void>;
}

const realClosers: RunClosers = {
  modbus: (runId) => (runId === undefined ? closeAllClients() : closeRunClients(runId)),
  net: (runId) => (runId === undefined ? closeAllNet() : closeRunNet(runId)),
  handles: (runId) => (runId === undefined ? closeAllHandles() : closeRunHandles(runId)),
};

export interface RunCleanupOptions {
  /** The run's session pool. Its closeAll ends every instrument session. */
  sessions?: { closeAll(): Promise<void> };
  /** Replaces the real closers, for tests. */
  closers?: Partial<RunClosers>;
}

/**
 * Closes everything in parallel. A failure in one part never stops the others; the failure messages are
 * returned (empty when all went well) so the caller can log them. It never throws.
 */
export async function closeRunResources(runId?: string, opts: RunCleanupOptions = {}): Promise<string[]> {
  const c: RunClosers = { ...realClosers, ...opts.closers };
  const jobs: Promise<void>[] = [c.modbus(runId), c.net(runId), c.handles(runId)];
  if (opts.sessions) jobs.push(opts.sessions.closeAll());
  const settled = await Promise.allSettled(jobs.map((j) => Promise.resolve(j)));
  return settled.flatMap((r) => (r.status === 'rejected' ? [r.reason instanceof Error ? r.reason.message : String(r.reason)] : []));
}

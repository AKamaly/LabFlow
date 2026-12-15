// What the engine process sets up before a run and releases after it (shell integration 2).
// - Secrets: main resolves DB aliases (passwords from the Keychain) and LabVIEW bridge tokens, and sends them with
//   each run request. The utility process has no safeStorage, so it never reads the Keychain itself.
// - Cleanup: every resource a run may leave open (instrument sessions, Modbus, network, run handles, queues and
//   other sync objects, bridge connections) is closed when the run ends or is aborted.
import { resolveConnection } from '../io/db/secrets';
import { closeAllBridges, setBridgeTokenProvider } from '../io/lvbridge';
import { closeRunResources } from '../io/run-cleanup';
import { setDbResolver } from './nodes/db';
import { setPythonPath } from './nodes/python';
import type { RunSecrets } from './contracts';
import type { SessionPoolLike } from './registry';
import { releaseRunSync } from './sync/run-sync';

export type { RunSecrets } from './contracts';

const bridgeKey = (resource: string) => resource.trim().toLowerCase();

/**
 * Installs the run's DB resolver and bridge token provider. The engine runs one program at a time in practice,
 * and every run carries the open project's secrets, so the latest run's set is the right one for all of them.
 */
export function applyRunSecrets(s: RunSecrets = {}): void {
  const db = s.db ?? {};
  setDbResolver((name) => {
    const text = name.trim();
    if (Object.prototype.hasOwnProperty.call(db, text)) return db[text];
    return resolveConnection(text, []);
  });
  const tokens = new Map(Object.entries(s.bridgeTokens ?? {}).map(([k, v]) => [bridgeKey(k), v]));
  setBridgeTokenProvider((resource) => tokens.get(bridgeKey(resource)));
  setPythonPath(s.pythonPath);
}

/**
 * Closes everything a run may have left open. Bridge connections are shared by every run, so they close only
 * when no other run is still going. Never throws; returns the failure messages.
 */
export async function cleanupRun(runId: string, sessions: SessionPoolLike, othersRunning: boolean): Promise<string[]> {
  const errors: string[] = [];
  try {
    releaseRunSync(runId);
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  }
  const jobs: Promise<unknown>[] = [closeRunResources(runId, { sessions }).then((m) => errors.push(...m))];
  if (!othersRunning) jobs.push(closeAllBridges().catch((e: unknown) => errors.push(e instanceof Error ? e.message : String(e))));
  await Promise.all(jobs);
  return errors;
}

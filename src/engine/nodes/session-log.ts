// Remembers each run's instrument sessions (resource and *IDN? reply) so a report footer can list them.
export interface SessionRecord { resource: string; idn: string; simulated: boolean }

const byRun = new Map<string, Map<string, SessionRecord>>();

export function recordSession(runId: string, sessionId: string, rec: SessionRecord): void {
  let m = byRun.get(runId);
  if (!m) byRun.set(runId, (m = new Map()));
  m.set(sessionId, rec);
  if (byRun.size > 50) byRun.delete(byRun.keys().next().value as string);   // bound memory across many runs
}

export function sessionsOf(runId: string): SessionRecord[] {
  return [...(byRun.get(runId)?.values() ?? [])];
}

/** Fills in a session's *IDN? reply when it was not known at open (a class node asked for it later). */
export function updateSessionIdn(runId: string, sessionId: string, idn: string): void {
  const rec = byRun.get(runId)?.get(sessionId);
  if (rec && !rec.idn) rec.idn = idn;
}

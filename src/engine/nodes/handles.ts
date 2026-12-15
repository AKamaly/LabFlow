// Run-scoped handles for nodes that open something and pass it on as a `session` wire (INI files, data logs, databases).
// The wire carries a string id; the object lives here, in the engine process.
import { isAbsolute, resolve } from 'node:path';
import type { NodeContext } from '../registry';

interface Entry { kind: string; runId: string; value: unknown; close?: () => void | Promise<void> }
const table = new Map<string, Entry>();
let counter = 0;

export function putHandle(kind: string, runId: string, value: unknown, close?: Entry['close']): string {
  const id = `${kind}:${++counter}`;
  table.set(id, { kind, runId, value, close });
  return id;
}

export function getHandle<T>(kind: string, id: unknown): T {
  const e = typeof id === 'string' ? table.get(id) : undefined;
  if (!e || e.kind !== kind) throw new Error(`This ${kindName(kind)} is not open. Wire the reference from an Open node, and do not use it after Close.`);
  return e.value as T;
}

/** Removes a handle and runs its close hook. Closing twice is harmless. */
export async function dropHandle(kind: string, id: unknown): Promise<void> {
  const e = typeof id === 'string' ? table.get(id) : undefined;
  if (!e || e.kind !== kind) return;
  table.delete(id as string);
  await e.close?.();
}

/** Closes everything a run left open. The engine host calls this when a run ends or aborts. */
export async function closeRunHandles(runId: string): Promise<void> {
  for (const [id, e] of [...table]) {
    if (e.runId !== runId) continue;
    table.delete(id);
    try { await e.close?.(); } catch { /* best effort */ }
  }
}

/** Closes every handle of every run (engine shutdown, or a cleanup with no run id). */
export async function closeAllHandles(): Promise<void> {
  for (const [id, e] of [...table]) {
    table.delete(id);
    try { await e.close?.(); } catch { /* best effort */ }
  }
}

export function openHandleCount(): number {
  return table.size;
}

function kindName(kind: string): string {
  const names: Record<string, string> = { ini: 'config file', log: 'data log', db: 'database connection', tcp: 'TCP connection',
    tcpListener: 'TCP listener', udp: 'UDP socket',
    tdms: 'TDMS file', python: 'Python process' };
  return names[kind] ?? kind;
}

/** Relative paths are taken from the program's folder. */
export function resolvePath(ctx: Pick<NodeContext, 'programDir'>, p: unknown): string {
  const s = String(p ?? '');
  if (!s) throw new Error('A file path is needed.');
  return isAbsolute(s) ? s : resolve(ctx.programDir, s);
}

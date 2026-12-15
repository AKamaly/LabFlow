// The real dependencies of the engine utility process: the full node catalog, the instrument session pool and
// discovery. host-entry.ts passes these to the engine server; tests build them without Electron.
import { readFileSync } from 'node:fs';
import { listResources } from '../io/discover';
import { SessionPool } from '../io/session-pool';
import { packedLibResolver } from './packlib';
import { NodeRegistry, type SessionPoolLike } from './registry';
import { PackHost } from './packs/host';
import { bundledPacks } from './packs/bundled';
import type { EngineServerDeps } from './server';

/** A session pool that can also list instruments (instr.find calls `discover` when the pool has it). */
export type HostSessionPool = SessionPoolLike & { discover(): ReturnType<typeof listResources> };

export function hostDeps(): Omit<EngineServerDeps, 'registry' | 'sessions'> & { registry: NodeRegistry; packs: PackHost;
  sessions: (aliases: Record<string, string>) => HostSessionPool } {
  // I17: the engine's catalog is its PackHost's registry: the core pack (registerAll) plus installed packs.
  const packs = new PackHost(bundledPacks());
  const registry = packs.registry;
  return {
    registry,
    packs,
    sessions: (aliases) => Object.assign(new SessionPool({ aliases }), { discover: () => listResources() }),
    discover: () => listResources(),
    daqDevices: async () => (await import('../io/daq/usb-daq')).scanUsbDaq(),
    // Packed libraries are read from disk, once per run.
    compileOptions: (req) => ({ prebuilt: packedLibResolver(readLibrary, registry, { wantVersion: (lib) => req.libraries?.[lib] }) }),
  };
}

function readLibrary(absPath: string): Uint8Array | undefined {
  try {
    return new Uint8Array(readFileSync(absPath));
  } catch {
    return undefined;
  }
}

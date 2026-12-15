// Secrets for a run, resolved in main where the Keychain is (I6, I13). The engine utility process has no
// safeStorage, so main sends each run what it needs: full DB connection strings for the project's aliases, and the
// tokens of the LabVIEW bridges the programs call. No Electron import here, so it unit-tests with a fake store.
// LabVIEW is a trademark of National Instruments.
import { parseBridgeResource } from '../io/lvbridge';
import { resolveConnection, type SecretStore } from '../io/db/secrets';
import type { RunSecrets } from '../engine/contracts';
import type { DiagramNode, ProgramDoc, ProjectDoc } from '../shared/model/types';

/** The Keychain key of a bridge token: one per bridge address, case-insensitive host. */
export function bridgeSecretKey(resource: string): string | null {
  const a = parseBridgeResource(resource);
  return a ? `bridge:${a.host.toLowerCase()}:${a.port}` : null;
}

/** Every bridge address an lv.call node in these programs names. */
export function bridgeResourcesOf(docs: Record<string, ProgramDoc>): string[] {
  const out = new Set<string>();
  const walk = (nodes: DiagramNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'lv.call' && typeof n.config['host'] === 'string' && n.config['host'].trim()) out.add(n.config['host'].trim());
      for (const f of n.frames ?? []) walk(f.diagram.nodes);
    }
  };
  for (const d of Object.values(docs)) walk(d.diagram.nodes);
  return [...out];
}

/**
 * What a run needs from the Keychain. An alias whose password cannot be read is left out, so db.open names the
 * problem when the program uses it. With no store (Keychain unavailable) only password-free aliases resolve.
 */
export function runSecrets(project: ProjectDoc | null, docs: Record<string, ProgramDoc>, store?: Pick<SecretStore, 'get'>): RunSecrets {
  const aliases = project?.databases ?? [];
  const db: Record<string, string> = {};
  for (const a of aliases) {
    try {
      db[a.alias] = resolveConnection(a.alias, aliases, store);
    } catch { /* reported by db.open when used */ }
  }
  const bridgeTokens: Record<string, string> = {};
  for (const r of bridgeResourcesOf(docs)) {
    const key = bridgeSecretKey(r);
    if (!key || !store) continue;
    try {
      const t = store.get(key);
      if (t) bridgeTokens[r] = t;
    } catch { /* no Keychain: lv.call says no token is saved */ }
  }
  return { ...(Object.keys(db).length ? { db } : {}), ...(Object.keys(bridgeTokens).length ? { bridgeTokens } : {}) };
}

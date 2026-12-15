// Shell integration 3 (I13): LabVIEW bridge tokens. Settings sets and clears a bridge's token; main keeps it in the
// Keychain (SecretStore with safeStorage, key bridge:<host>:<port>) and never sends it back to the window. Runs get
// it per run through run-secrets.ts.
// LabVIEW is a trademark of National Instruments.
import { ipcMain } from 'electron';
import { parseBridgeResource } from '../io/lvbridge';
import type { SecretStore } from '../io/db/secrets';
import { IPC, type BridgeTokenInfo, type LfResult } from '../shared/ipc';
import { bridgeSecretKey } from './run-secrets';

type Store = Pick<SecretStore, 'set' | 'get' | 'delete' | 'aliases'>;

/** LVBRIDGE::host::port from what the user typed: that form, or host:port. Null when it is neither. */
export function bridgeResource(address: string): string | null {
  const a = address.trim();
  if (parseBridgeResource(a)) return a;
  const m = /^([^\s:]+):(\d{1,5})$/.exec(a);
  return m && parseBridgeResource(`LVBRIDGE::${m[1]}::${m[2]}`) ? `LVBRIDGE::${m[1]}::${m[2]}` : null;
}

/** What Settings shows for a saved token: never the token, at most its last four characters when it is long. */
export function tokenHint(token: string): string {
  return token.length >= 16 ? `Saved, ends in ${token.slice(-4)}` : 'Saved';
}

const BAD_ADDRESS = 'Type the bridge address as LVBRIDGE::host::port or host:port, for example lab-pc:3363.';

export function bridgeTokenService(store: Store) {
  const keyOf = (address: string): { resource: string; key: string } => {
    const resource = bridgeResource(address);
    const key = resource ? bridgeSecretKey(resource) : null;
    if (!resource || !key) throw new Error(BAD_ADDRESS);
    return { resource, key };
  };
  const info = (key: string): BridgeTokenInfo | null => {
    const m = /^bridge:(.+):(\d+)$/.exec(key);
    if (!m) return null;
    let hint = 'Saved';
    try {
      hint = tokenHint(store.get(key) ?? '');
    } catch {
      hint = 'Saved (the Keychain is locked)';
    }
    return { host: m[1], port: Number(m[2]), hint };
  };
  return {
    list(): BridgeTokenInfo[] {
      return store.aliases().filter((k) => k.startsWith('bridge:')).sort().map(info).filter((x): x is BridgeTokenInfo => !!x);
    },
    set(address: string, token: string): BridgeTokenInfo {
      const { key } = keyOf(address);
      const t = token.trim();
      if (!t) throw new Error('Paste the token shown by the bridge on the LabVIEW PC.');
      store.set(key, t);
      return info(key)!;
    },
    clear(address: string): void {
      store.delete(keyOf(address).key);
    },
    /** The token for a bridge resource (main only). */
    tokenFor(resource: string): string | undefined {
      const key = bridgeSecretKey(resource);
      return key ? store.get(key) : undefined;
    },
  };
}

export type BridgeTokenService = ReturnType<typeof bridgeTokenService>;

export function registerBridgeIpc(svc: BridgeTokenService): void {
  const wrap = <A extends unknown[], R>(fn: (...a: A) => R) => (_e: unknown, ...a: A): LfResult<Awaited<R>> => {
    try {
      return { ok: true, value: fn(...a) as Awaited<R> };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
  ipcMain.handle(IPC.bridgeList, wrap(() => svc.list()));
  ipcMain.handle(IPC.bridgeSetToken, wrap((address: string, token: string) => svc.set(String(address), String(token))));
  ipcMain.handle(IPC.bridgeClearToken, wrap((address: string) => svc.clear(String(address))));
}

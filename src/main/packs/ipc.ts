// IPC handlers for the Pack Manager (Tools > Packs...). Main wires them with one loop (see packs-wiring.ts):
//   for (const [ch, fn] of Object.entries(packIpcHandlers(service, deps))) ipcMain.handle(ch, (_e, ...a) => fn(...a));
// Arguments come from the renderer, so each one is checked. Install accepts only a folder the user picked in the
// native folder dialog during this session.
import type { PackStatus, ReloadRequest } from '../../engine/packs/host';
import type { InstalledPack, PackInspection } from '../../shared/packs';
import type { PackService } from './manager';

/** Channel names. The same strings are in IPC (src/shared/ipc.ts) and window.lf.packs. */
export const PACK_IPC = {
  list: 'packs:list',
  pickFolder: 'packs:pickFolder',
  install: 'packs:install',
  uninstall: 'packs:uninstall',
  setEnabled: 'packs:setEnabled',
} as const;

export interface PackIpcDeps {
  /** Shows the native folder picker (dialog.showOpenDialog with openDirectory). Null when cancelled. */
  pickFolder(): Promise<string | null>;
  /** Sends the request to the engine's PackHost.reload and returns its packs(). */
  reloadEngine(req: ReloadRequest): Promise<PackStatus[]>;
}

type Handler = (...args: unknown[]) => Promise<unknown>;

export function packIpcHandlers(svc: PackService, deps: PackIpcDeps): Record<string, Handler> {
  const picked = new Set<string>();
  let engine: PackStatus[] = [];
  const bad = (): never => { throw new Error('Bad pack request.'); };
  const scopeOf = (v: unknown): 'user' | 'project' => (v === 'user' || v === 'project' ? v : bad());
  const toggleScopeOf = (v: unknown): 'bundled' | 'user' | 'project' => (v === 'bundled' ? v : scopeOf(v));
  const idOf = (v: unknown): string => (typeof v === 'string' && v.length > 0 && v.length <= 40 ? v : bad());
  const boolOf = (v: unknown): boolean => (typeof v === 'boolean' ? v : bad());
  const reload = async (): Promise<InstalledPack[]> => {
    engine = await deps.reloadEngine(await svc.engineRequest());
    return svc.list(engine);
  };

  return {
    [PACK_IPC.list]: async () => svc.list(engine),
    [PACK_IPC.pickFolder]: async (): Promise<PackInspection | null> => {
      const folder = await deps.pickFolder();
      if (!folder) return null;
      picked.add(folder);
      return svc.inspect(folder);
    },
    [PACK_IPC.install]: async (folder, scope, replace) => {
      if (typeof folder !== 'string' || !picked.has(folder)) throw new Error('Pick the pack folder with Install from Folder first.');
      await svc.install(folder, scopeOf(scope), { replace: boolOf(replace) });
      picked.delete(folder);
      return reload();
    },
    [PACK_IPC.uninstall]: async (id, scope) => {
      await svc.uninstall(idOf(id), scopeOf(scope));
      return reload();
    },
    [PACK_IPC.setEnabled]: async (id, scope, enabled) => {
      const s = toggleScopeOf(scope);
      const on = boolOf(enabled);
      await svc.setEnabled(idOf(id), s, on);
      return reload();
    },
  };
}

/** Pack id to folder for the packs the engine loaded, for the lfpack:// protocol. */
export function loadedPackDirs(engine: PackStatus[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of engine) if (p.status === 'loaded' && p.id && p.dir) out[p.id] = p.dir;
  return out;
}

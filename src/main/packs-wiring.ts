// Shell integration 2 (I17): node packs in the running app. The engine's PackHost loads them (pack code runs
// there only); main lists, installs and toggles them (PackService), keeps stand-ins for compile (pack-catalog.ts),
// serves pack control files at lfpack://, and starts a fresh engine after an install, uninstall or toggle so no
// stale pack module stays in the engine's module cache.
import { dialog, ipcMain, protocol, type BrowserWindow } from 'electron';
import { t } from '../shared/i18n';
import type { EngineEvent } from '../engine/contracts';
import type { PackStatus, ReloadRequest } from '../engine/packs/host';
import type { NodeRegistry } from '../engine/registry';
import { IPC, type ShellEvent } from '../shared/ipc';
import type { ControlMeta, NodeMeta } from '../shared/catalog';
import type { ProjectDoc } from '../shared/model/types';
import { applyPackCatalog, packControls, setPackPortsResolver } from './pack-catalog';
import { packIpcHandlers, loadedPackDirs } from './packs/ipc';
import { PackService, projectPacksDir } from './packs/manager';
import { BUNDLED_MANIFESTS } from '../engine/packs/bundled-manifests';
import { makePackProtocolHandler, PACK_SCHEME, PACK_SCHEME_PRIVILEGES } from './packs/protocol';
import { askEngine, type EngineLike } from './project-ipc';
import type { SettingsStore } from './settings';

/** Call before app ready: lfpack:// must be registered as a privileged scheme before any window loads. */
export function registerPackScheme(): void {
  protocol.registerSchemesAsPrivileged([PACK_SCHEME_PRIVILEGES]);
}

export interface PackEngine extends EngineLike {
  busy(): boolean;
  restart(): void;
  onStart(cb: () => void): () => void;
  /** After a crash loop the engine runs without user and project packs until the packs change. */
  safeMode?(): boolean;
}

/** In safe mode no pack folder is loaded; the bundled packs live in the engine and stay. */
export function packRequestFor(req: ReloadRequest, safeMode: boolean): ReloadRequest {
  return safeMode ? { ...req, dirs: [] } : req;
}

export interface PackWiringDeps {
  engine: PackEngine;
  registry: NodeRegistry;
  project(): { doc: ProjectDoc; path: string } | null;
  getWindow(): BrowserWindow | null;
  send(channel: string, payload: unknown): void;
  settings?: SettingsStore;
  userRoot?: string;
}

const isPacksResult = (e: EngineEvent, id: string): e is Extract<EngineEvent, { t: 'packsResult' }> => e.t === 'packsResult' && e.reqId === id;

export interface PackWiring {
  service: PackService;
  /** The engine's last pack rows. */
  status(): PackStatus[];
  /** Loads the current pack set into the running engine and refreshes the catalog. */
  reload(): Promise<PackStatus[]>;
  /** The engine's catalog after the last reload (nodes from every pack, pack controls). */
  catalog(): { nodes: NodeMeta[]; controls: ControlMeta[] };
}

export function setupPacks(deps: PackWiringDeps): PackWiring {
  const service = new PackService({
    projectRoot: () => {
      const p = deps.project();
      return p ? projectPacksDir(p.path) : null;
    },
    bundled: BUNDLED_MANIFESTS,
    ...(deps.settings ? { settings: deps.settings } : {}),
    ...(deps.userRoot ? { userRoot: deps.userRoot } : {}),
  });
  let status: PackStatus[] = [];
  let nodes: NodeMeta[] = [];

  const send = async (req: ReloadRequest): Promise<PackStatus[]> => {
    const e = await askEngine(deps.engine, (reqId) => ({ t: 'packs', reqId, dirs: req.dirs, disabled: req.disabled }),
      isPacksResult, 30_000, 'The engine did not load the packs in time.');
    status = e.packs;
    nodes = e.nodes;
    applyPackCatalog(deps.registry, e.nodes, e.controls);
    deps.send(IPC.shellEvent, { t: 'catalog' } satisfies ShellEvent);
    if (e.error) throw new Error(e.error);
    return e.packs;
  };
  const reload = async () => send(packRequestFor(await service.engineRequest(), deps.engine.safeMode?.() ?? false));

  // Every fresh engine process starts with the core pack only: load the user's packs into it.
  let ready: Promise<PackStatus[]> = Promise.resolve([]);
  deps.engine.onStart(() => {
    ready = reload();
    ready.catch(() => undefined);
  });

  setPackPortsResolver(async (kind, config) => {
    const e = await askEngine(deps.engine, (reqId) => ({ t: 'catalogPorts', reqId, kind, config }),
      (x, id): x is Extract<EngineEvent, { t: 'catalogPortsResult' }> => x.t === 'catalogPortsResult' && x.reqId === id,
      5000, `The engine did not give the ports of ${kind} in time.`);
    return e.result;
  });

  const handlers = packIpcHandlers(service, {
    pickFolder: async () => {
      const w = deps.getWindow();
      const opts = { title: t('dialog.choosePackFolder'), properties: ['openDirectory' as const] };
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
    // A fresh engine process, so a reinstalled pack's sub-modules load again; onStart loads the new set.
    reloadEngine: async () => {
      deps.engine.restart();
      return ready;
    },
  });
  for (const [ch, fn] of Object.entries(handlers)) ipcMain.handle(ch, (_e, ...a: unknown[]) => fn(...a));
  ipcMain.handle(IPC.catalogControls, () => packControls());

  protocol.handle(PACK_SCHEME, makePackProtocolHandler(() => loadedPackDirs(status)));

  return { service, status: () => status, reload, catalog: () => ({ nodes, controls: packControls() }) };
}

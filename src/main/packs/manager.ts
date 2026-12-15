// Main-process pack management: list, inspect, install, uninstall, enable and disable. Never runs pack code;
// it reads manifests only. The engine loads the packs (src/engine/packs) from engineRequest().
//
// Locations: user packs in <appData>/packs/<id>/ (app-data.ts), project packs in <project>/packs/<id>/.
// State in settings.json under `packs`: { disabled: pack ids, trusted: project pack folders the user enabled }.
// A project pack arrives with a project someone else may have written, so it runs only after the user enables it.
import fs from 'node:fs';
import path from 'node:path';
import { CORE_MANIFEST, CORE_PACK_ID } from '../../engine/packs/core';
import type { BundledManifest } from '../../engine/packs/bundled-manifests';
import type { PackStatus, ReloadRequest } from '../../engine/packs/host';
import { readManifest, resolveEntry } from '../../engine/packs/loader';
import { PERMISSION_TEXT, type PackManifest } from '../../engine/packs/manifest';
import type { InstalledPack, PackInspection } from '../../shared/packs';
import { SettingsStore } from '../settings';
import { appDataDir } from '../app-data';

export function defaultUserPacksDir(): string {
  return path.join(appDataDir(), 'packs');
}

/** The packs folder beside a project file (`<project>/packs`). */
export function projectPacksDir(projectFile: string): string {
  return path.join(path.dirname(projectFile), 'packs');
}

export interface PackServiceOptions {
  userRoot?: string;
  /** The open project's packs folder, or null when no project is open. */
  projectRoot?: () => string | null;
  settings?: SettingsStore;
  /** Packs that ship with LabFlow (BUNDLED_MANIFESTS). Listed after core; they can be turned off, not uninstalled. */
  bundled?: readonly BundledManifest[];
}

interface PackState { disabled: string[]; trusted: string[] }

const MAX_FILES = 5000;
const MAX_BYTES = 500 * 1024 * 1024;
const STAGING = '.staging';
const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;

export class PackService {
  readonly userRoot: string;
  private readonly projectRoot: () => string | null;
  private readonly settings: SettingsStore;
  private readonly bundled: readonly BundledManifest[];

  constructor(opts: PackServiceOptions = {}) {
    this.userRoot = opts.userRoot ?? defaultUserPacksDir();
    this.projectRoot = opts.projectRoot ?? (() => null);
    this.settings = opts.settings ?? new SettingsStore();
    this.bundled = opts.bundled ?? [];
  }

  private root(scope: 'user' | 'project'): string {
    if (scope === 'user') return this.userRoot;
    const r = this.projectRoot();
    if (!r) throw new Error('Open a project to use project packs.');
    return r;
  }

  private async state(): Promise<PackState> {
    const raw = (await this.settings.load()).packs as Partial<PackState> | undefined;
    const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    return { disabled: strs(raw?.disabled), trusted: strs(raw?.trusted) };
  }

  private async updateState(fn: (s: PackState) => PackState): Promise<void> {
    const cur = await this.state();
    const next = fn(cur);
    await this.settings.update((s) => ({ ...s, packs: { disabled: [...new Set(next.disabled)].sort(), trusted: [...new Set(next.trusted)].sort() } }));
  }

  /** Pack folders under a root, as { folder, manifest | error }. Hidden folders are skipped. */
  private scan(root: string | null): { dir: string; manifest: PackManifest | null; error?: string }[] {
    if (!root || !fs.existsSync(root)) return [];
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name).sort()
      .map((name) => {
        const dir = path.join(root, name);
        try {
          return { dir, manifest: readManifest(dir) };
        } catch (err) {
          return { dir, manifest: null, error: (err as Error).message };
        }
      });
  }

  /** Every pack: core, then project packs, then user packs. `engine` adds load errors and registered kinds. */
  async list(engine: PackStatus[] = []): Promise<InstalledPack[]> {
    const st = await this.state();
    const disabled = new Set(st.disabled);
    const trusted = new Set(st.trusted);
    const coreKinds = engine.find((e) => e.id === CORE_PACK_ID)?.kinds ?? [];
    const out: InstalledPack[] = [{ id: CORE_PACK_ID, scope: 'core', dir: null, manifest: CORE_MANIFEST, enabled: true, trusted: true, kinds: coreKinds }];
    for (const b of this.bundled) {
      const eng = engine.find((e) => e.id === b.manifest.id && e.dir === null);
      const p: InstalledPack = { id: b.manifest.id, scope: 'bundled', dir: null, manifest: b.manifest, enabled: !disabled.has(b.manifest.id), trusted: true,
        kinds: eng?.status === 'loaded' ? eng.kinds : [] };
      if (eng?.status === 'failed' && eng.error) p.error = eng.error;
      out.push(p);
    }
    const row = (scope: 'user' | 'project', s: { dir: string; manifest: PackManifest | null; error?: string }): InstalledPack => {
      const isTrusted = scope === 'user' || trusted.has(s.dir);
      const enabled = !!s.manifest && isTrusted && !disabled.has(s.manifest.id);
      const eng = engine.find((e) => e.dir === s.dir);
      const p: InstalledPack = { id: s.manifest?.id ?? path.basename(s.dir), scope, dir: s.dir, manifest: s.manifest, enabled, trusted: isTrusted,
        kinds: eng?.status === 'loaded' ? eng.kinds : [] };
      const error = s.error ?? (eng?.status === 'failed' ? eng.error : undefined);
      if (error) p.error = error;
      return p;
    };
    const project = this.scan(this.projectRoot()).map((s) => row('project', s));
    const activeProjectIds = new Set(project.filter((p) => p.enabled).map((p) => p.id));
    const user = this.scan(this.userRoot).map((s) => {
      const p = row('user', s);
      if (p.manifest && activeProjectIds.has(p.id)) p.shadowedBy = 'project';
      return p;
    });
    return [...out, ...project, ...user];
  }

  /** What the engine should load: trusted project packs first (they win clashes), then user packs. */
  async engineRequest(): Promise<ReloadRequest> {
    const st = await this.state();
    const trusted = new Set(st.trusted);
    const project = this.scan(this.projectRoot()).filter((s) => trusted.has(s.dir)).map((s) => s.dir);
    const user = this.scan(this.userRoot).map((s) => s.dir);
    return { dirs: [...project, ...user], disabled: st.disabled };
  }

  /** Reads a folder the user picked, for the install card. Runs no pack code. */
  async inspect(folder: string): Promise<PackInspection> {
    try {
      const manifest = readManifest(folder);
      resolveEntry(folder, manifest);
      const { files, bytes } = walk(folder);
      const installed = await this.list();
      const replaces = installed.find((p) => p.scope !== 'core' && p.manifest?.id === manifest.id) ?? null;
      return { ok: true, folder, manifest, files, bytes, replaces,
        permissions: manifest.permissions.map((id) => ({ id, text: PERMISSION_TEXT[id] })) };
    } catch (e) {
      return { ok: false, folder, error: (e as Error).message };
    }
  }

  /** Copies a pack folder into the user or project packs folder as `<root>/<id>`. Returns the new list. */
  async install(folder: string, scope: 'user' | 'project', opts: { replace?: boolean } = {}): Promise<InstalledPack[]> {
    const manifest = readManifest(folder);
    resolveEntry(folder, manifest);
    walk(folder);
    if (this.bundled.some((b) => b.manifest.id === manifest.id)) {
      throw new Error(`Pack ${manifest.id} ships with LabFlow, so it cannot be installed again. Turn the built-in copy on or off instead.`);
    }
    const root = this.root(scope);
    const existing = this.scan(root).find((s) => s.manifest?.id === manifest.id || path.basename(s.dir) === manifest.id);
    if (existing && path.resolve(existing.dir) === path.resolve(folder)) throw new Error(`Pack ${manifest.id} is already in place.`);
    if (existing && !opts.replace) throw new Error(`Pack ${manifest.id} is already installed. Uninstall it first, or choose Replace.`);
    const stagingRoot = path.join(root, STAGING);
    await fs.promises.mkdir(stagingRoot, { recursive: true });
    const staged = await fs.promises.mkdtemp(path.join(stagingRoot, `${manifest.id}-`));
    try {
      await fs.promises.cp(folder, staged, { recursive: true, verbatimSymlinks: true, errorOnExist: true });
      const dest = path.join(root, manifest.id);
      if (existing) await fs.promises.rm(existing.dir, { recursive: true, force: true });
      await fs.promises.rename(staged, dest);
      if (scope === 'project') await this.updateState((s) => ({ ...s, trusted: [...s.trusted, dest] }));
      await this.updateState((s) => ({ ...s, disabled: s.disabled.filter((d) => d !== manifest.id) }));
    } finally {
      await fs.promises.rm(staged, { recursive: true, force: true });
      if (fs.existsSync(stagingRoot) && fs.readdirSync(stagingRoot).length === 0) await fs.promises.rmdir(stagingRoot);
    }
    return this.list();
  }

  private findInstalled(id: string, scope: 'user' | 'project'): string {
    const hit = ID_RE.test(id) ? this.scan(this.root(scope)).find((s) => s.manifest?.id === id || (!s.manifest && path.basename(s.dir) === id)) : undefined;
    if (!hit) throw new Error(`No ${scope} pack ${id} is installed.`);
    return hit.dir;
  }

  /** Removes the pack's folder. */
  async uninstall(id: string, scope: 'bundled' | 'user' | 'project'): Promise<InstalledPack[]> {
    if (scope === 'bundled') throw new Error('Packs that ship with LabFlow cannot be uninstalled. Turn them off instead.');
    const dir = this.findInstalled(id, scope);
    await fs.promises.rm(dir, { recursive: true, force: true });
    await this.updateState((s) => ({ ...s, trusted: s.trusted.filter((t) => t !== dir) }));
    return this.list();
  }

  /**
   * Turns a pack on or off. Disabling is by id, so it turns off every copy of that pack.
   * Enabling a project pack also trusts that folder.
   */
  async setEnabled(id: string, scope: 'bundled' | 'user' | 'project', enabled: boolean): Promise<InstalledPack[]> {
    if (scope === 'bundled') {
      if (!this.bundled.some((b) => b.manifest.id === id)) throw new Error(`No bundled pack ${id} ships with LabFlow.`);
      await this.updateState((s) => ({ ...s, disabled: enabled ? s.disabled.filter((d) => d !== id) : [...s.disabled, id] }));
      return this.list();
    }
    const dir = this.findInstalled(id, scope);
    await this.updateState((s) => (enabled
      ? { disabled: s.disabled.filter((d) => d !== id), trusted: scope === 'project' ? [...s.trusted, dir] : s.trusted }
      : { ...s, disabled: [...s.disabled, id] }));
    return this.list();
  }
}

/** Counts files and bytes, refusing links and oversize packs. */
function walk(folder: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  const visit = (dir: string, rel: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) throw new Error(`This pack contains a link (${r}). Packs must be plain files and folders.`);
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) visit(abs, r);
      else if (e.isFile()) {
        files++;
        bytes += fs.statSync(abs).size;
        if (files > MAX_FILES) throw new Error(`This pack has more than ${MAX_FILES} files.`);
        if (bytes > MAX_BYTES) throw new Error('This pack is larger than 500 MB.');
      } else throw new Error(`This pack contains ${r}, which is not a plain file.`);
    }
  };
  visit(folder, '');
  return { files, bytes };
}

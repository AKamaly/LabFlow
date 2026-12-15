// PackHost: the engine's registry plus the packs loaded into it, reloadable when packs are enabled, disabled,
// installed or removed. The engine process owns one (host-deps.ts).
import { NodeRegistry } from '../registry';
import { CORE_MANIFEST, CORE_PACK_ID, registerCorePack } from './core';
import { ControlRegistry, loadPacksDetailed, registerBundledPack, type LoadResult } from './loader';
import type { PackManifest } from './manifest';

/** One row of the engine's pack state. Plain data, safe to send to main and the renderer. */
export interface PackStatus {
  id: string | null;   // null when the manifest could not be read
  manifest: PackManifest | null;
  dir: string | null;  // null for core
  status: 'loaded' | 'disabled' | 'failed';
  error?: string;
  kinds: string[];     // node kinds the pack registered
  controls: string[];  // control kinds the pack registered
}

export interface ReloadRequest {
  /** Pack folders in priority order (project packs first, then user packs). */
  dirs: string[];
  /** Pack ids to skip. */
  disabled?: string[];
  timeoutMs?: number;
}

/** A pack the app bundles (imported statically, for example packs/daq-labjack). */
export interface BundledPack { manifest: unknown; definition: unknown; dir?: string }

export class PackHost {
  readonly registry = new NodeRegistry();
  readonly controls = new ControlRegistry();
  private state: PackStatus[] = [];

  constructor(private readonly bundled: BundledPack[] = []) {
    registerCorePack(this.registry);
    this.state = [this.coreStatus()];
  }

  private coreStatus(): PackStatus {
    return { id: CORE_PACK_ID, manifest: CORE_MANIFEST, dir: null, status: 'loaded',
      kinds: this.registry.list().filter((d) => this.registry.packOf(d.kind) === CORE_PACK_ID).map((d) => d.kind), controls: [] };
  }

  /** Drops every non-core node and control, then registers the bundled packs and loads `dirs` again. Core is never touched. */
  async reload(req: ReloadRequest): Promise<LoadResult> {
    for (const d of this.registry.list()) if (this.registry.packOf(d.kind) !== CORE_PACK_ID) this.registry.unregister(d.kind);
    for (const c of this.controls.list()) this.controls.unregister(c.def.kind);
    const kindsOf = (id: string) => this.registry.list().filter((d) => this.registry.packOf(d.kind) === id).map((d) => d.kind);
    const ctlsOf = (id: string) => this.controls.list().filter((c) => c.pack === id).map((c) => c.def.kind);
    const rows: PackStatus[] = [this.coreStatus()];
    for (const b of this.bundled) {
      try {
        const r = registerBundledPack(b.manifest, b.definition, this.registry, { dir: b.dir, controls: this.controls, disabled: req.disabled });
        rows.push({ id: r.manifest.id, manifest: r.manifest, dir: b.dir ?? null, status: r.status,
          kinds: kindsOf(r.manifest.id), controls: ctlsOf(r.manifest.id) });
      } catch (e) {
        rows.push({ id: null, manifest: null, dir: b.dir ?? null, status: 'failed', error: (e as Error).message, kinds: [], controls: [] });
      }
    }
    const r = await loadPacksDetailed(req.dirs, this.registry, { disabled: req.disabled, controls: this.controls, timeoutMs: req.timeoutMs });
    for (const dir of req.dirs) {
      const ok = r.loaded.find((x) => x.dir === dir);
      const off = r.disabled.find((x) => x.dir === dir);
      const bad = r.failed.find((x) => x.dir === dir);
      if (ok) rows.push({ id: ok.manifest.id, manifest: ok.manifest, dir, status: 'loaded', kinds: kindsOf(ok.manifest.id), controls: ctlsOf(ok.manifest.id) });
      else if (off) rows.push({ id: off.manifest.id, manifest: off.manifest, dir, status: 'disabled', kinds: [], controls: [] });
      else if (bad) rows.push({ id: null, manifest: null, dir, status: 'failed', error: bad.error, kinds: [], controls: [] });
    }
    this.state = rows;
    return { loaded: r.loaded.map((x) => x.manifest), failed: r.failed, disabled: r.disabled.map((x) => x.manifest) };
  }

  /** The pack state after the last reload, core first. */
  packs(): PackStatus[] {
    return structuredClone(this.state);
  }
}

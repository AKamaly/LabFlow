// The renderer's node catalog: NodeMeta from main (catalog:get), plus cached ports for nodes whose
// ports depend on config. Palettes, Quick Add, the diagram and the Inspector all read this.
import { create } from 'zustand';
import type { PortDef } from '../../engine/registry';
import type { NodeMeta } from '../../shared/catalog';

export interface NodePorts { inputs: PortDef[]; outputs: PortDef[] }

/** What the diagram needs from a catalog. Tests build one from describe(registry). */
export interface CatalogLike {
  get(kind: string): NodeMeta | undefined;
  /** Ports for this config. Dynamic nodes fall back to their default-config ports until fetched. */
  ports(kind: string, config: Record<string, unknown>): NodePorts | null;
}

export class Catalog implements CatalogLike {
  private byKind: Map<string, NodeMeta>;
  private dynamic = new Map<string, NodePorts>();

  constructor(readonly metas: NodeMeta[] = []) {
    this.byKind = new Map(metas.map((m) => [m.kind, m]));
  }

  get(kind: string): NodeMeta | undefined {
    return this.byKind.get(kind);
  }

  list(): NodeMeta[] {
    return this.metas;
  }

  static key(kind: string, config: Record<string, unknown>): string {
    return `${kind}|${JSON.stringify(config)}`;
  }

  isDynamic(kind: string): boolean {
    const m = this.byKind.get(kind);
    return !!m && (m.inputs === 'dynamic' || m.outputs === 'dynamic');
  }

  hasPorts(kind: string, config: Record<string, unknown>): boolean {
    return !this.isDynamic(kind) || this.dynamic.has(Catalog.key(kind, config));
  }

  setPorts(kind: string, config: Record<string, unknown>, ports: NodePorts): void {
    this.dynamic.set(Catalog.key(kind, config), ports);
  }

  ports(kind: string, config: Record<string, unknown>): NodePorts | null {
    const m = this.byKind.get(kind);
    if (!m) return null;
    const cached = this.dynamic.get(Catalog.key(kind, config));
    return {
      inputs: m.inputs === 'dynamic' ? (cached?.inputs ?? m.defaultPorts.inputs) : m.inputs,
      outputs: m.outputs === 'dynamic' ? (cached?.outputs ?? m.defaultPorts.outputs) : m.outputs,
    };
  }
}

interface CatalogState {
  catalog: Catalog;
  /** Bumps whenever dynamic ports arrive, so views re-render. */
  version: number;
  load(): Promise<void>;
  /** Fetches ports for dynamic nodes not cached yet. */
  ensurePorts(nodes: { kind: string; config: Record<string, unknown> }[]): void;
}

const pending = new Set<string>();

export const useCatalog = create<CatalogState>()((set, get) => ({
  catalog: new Catalog(),
  version: 0,
  load: async () => {
    const metas = await window.lf.catalog.get();
    set((s) => ({ catalog: new Catalog(metas), version: s.version + 1 }));
  },
  ensurePorts: (nodes) => {
    const { catalog } = get();
    for (const n of nodes) {
      if (catalog.hasPorts(n.kind, n.config)) continue;
      const key = Catalog.key(n.kind, n.config);
      if (pending.has(key)) continue;
      pending.add(key);
      void window.lf.catalog.ports(n.kind, n.config).then((r) => {
        pending.delete(key);
        if ('error' in r) return;
        get().catalog.setPorts(n.kind, n.config, r);
        set((s) => ({ version: s.version + 1 }));
      });
    }
  },
}));

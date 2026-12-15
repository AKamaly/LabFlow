// The pack author API: what a pack's entry module exports and what LabFlow hands it.
// See docs/PACKS.md for the guide.
import { z } from 'zod';
import type { PanelItem } from '../../shared/model/types';
import { CATEGORIES, type NodeDef } from '../registry';
import { ENGINE_API, PACK_PERMISSIONS, type PackManifest } from './manifest';

export type { Category, NodeContext, NodeDef, PortDef, PortType } from '../registry';
export type { PackManifest, PackPermission } from './manifest';

export interface ControlKindDef {
  kind: string;   // namespaced '<packId>/<name>'; the loader adds the prefix when the pack writes just '<name>'
  title: string; group: string; roles: ('control' | 'indicator')[];
  defaults: Omit<PanelItem, 'id' | 'x' | 'y' | 'label' | 'kind'>;
  component: string;   // path, inside the pack, to a renderer ES module whose default export is the control's component
}

export interface NodePack {
  manifest: PackManifest;
  nodes: NodeDef<any>[];
  controls?: ControlKindDef[];
  dataTypes?: never;   // types stay core-only in v1
}

/** What an entry module's default export holds (or what its factory returns). */
export type PackDefinition = Omit<NodePack, 'manifest'>;

/** Used inside a pack's entry module. Returns its argument; it exists for type checking and readability. */
export function definePack(p: Omit<NodePack, 'manifest'>): Omit<NodePack, 'manifest'> {
  return p;
}

/**
 * The object a factory-style entry receives: `export default function (lf) { return lf.definePack({...}) }`.
 * Using `lf.z` keeps config schemas on LabFlow's own zod, so config forms (JSON Schema) work.
 */
export interface PackSdk {
  engineApi: typeof ENGINE_API;
  definePack: typeof definePack;
  z: typeof z;
  categories: readonly string[];
  permissions: readonly string[];
  manifest: Readonly<PackManifest>;
}

export function makeSdk(manifest: PackManifest): PackSdk {
  return Object.freeze({ engineApi: ENGINE_API, definePack, z, categories: CATEGORIES, permissions: PACK_PERMISSIONS,
    manifest: Object.freeze({ ...manifest, permissions: [...manifest.permissions] }) });
}

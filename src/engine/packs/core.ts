// The core pack: every built-in node, registered through the same pack path as any other pack.
// Same code as before: the defs come from nodes/index.ts registerAll, collected into a pack. Core kinds keep
// their unprefixed names (num.add, not core/num.add).
import coreManifestJson from '../../../packs/core/lfpack.json';
import { registerAll } from '../nodes';
import { NodeRegistry } from '../registry';
import type { PackManifest } from './manifest';
import { definePack, type NodePack } from './sdk';

export const CORE_PACK_ID = 'core';
export const CORE_MANIFEST: PackManifest = Object.freeze({ ...(coreManifestJson as PackManifest),
  permissions: [...(coreManifestJson as PackManifest).permissions] });

let cached: NodePack | undefined;

/** The core pack. Built once; later lanes that append to registerAll are picked up automatically. */
export function corePack(): NodePack {
  if (!cached) {
    const collect = new NodeRegistry();
    registerAll(collect);
    cached = { manifest: CORE_MANIFEST, ...definePack({ nodes: collect.list() }) };
  }
  return cached;
}

/** Registers every core node into `reg` (unprefixed, pack 'core') and returns the core manifest. */
export function registerCorePack(reg: NodeRegistry): PackManifest {
  for (const def of corePack().nodes) reg.register(def, CORE_PACK_ID);
  return CORE_MANIFEST;
}

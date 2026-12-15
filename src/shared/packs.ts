// Pack Manager data and API shared by main and the renderer (Tools > Packs...). Plain data only.
import type { PackManifest, PackPermission } from '../engine/packs/manifest';

export type { PackManifest, PackPermission } from '../engine/packs/manifest';
export { PACK_PERMISSIONS, PERMISSION_TEXT } from '../engine/packs/manifest';

/**
 * Where a pack lives: core (built in, always on), bundled (ships with LabFlow, can be turned off, not uninstalled),
 * the user's packs folder, or the open project's packs folder.
 */
export type PackScope = 'core' | 'bundled' | 'user' | 'project';

/** The exact text of the install card. */
export const INSTALL_WARNING = 'This pack runs code on your Mac. Install it only from someone you trust.';

export interface InstalledPack {
  id: string;                      // the manifest id, or the folder name when the manifest is unreadable
  scope: PackScope;
  dir: string | null;              // null for core
  manifest: PackManifest | null;   // null when lfpack.json is missing or invalid
  error?: string;                  // why the manifest is unusable, or why the engine could not load the pack
  enabled: boolean;                // will the engine load it
  trusted: boolean;                // project packs only run after the user enables them once; always true for user and core
  shadowedBy?: 'project';          // a user pack whose id the project also provides: the project copy is used
  kinds: string[];                 // node kinds the engine registered for it (empty when not loaded)
}

/** What the install card shows for a folder the user picked. */
export type PackInspection =
  | { ok: true; folder: string; manifest: PackManifest; permissions: { id: PackPermission; text: string }[];
      files: number; bytes: number; replaces: InstalledPack | null }
  | { ok: false; folder: string; error: string };

/** The API the Pack Manager uses. Main implements it over IPC (src/main/packs/ipc.ts). */
export interface PackManagerApi {
  list(): Promise<InstalledPack[]>;
  /** Shows the folder picker and inspects the choice. Null when the user cancels. */
  pickFolder(): Promise<PackInspection | null>;
  install(folder: string, scope: 'user' | 'project', replace: boolean): Promise<InstalledPack[]>;
  uninstall(id: string, scope: 'user' | 'project'): Promise<InstalledPack[]>;
  setEnabled(id: string, scope: 'bundled' | 'user' | 'project', enabled: boolean): Promise<InstalledPack[]>;
}

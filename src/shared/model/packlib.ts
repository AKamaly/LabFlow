// Packed libraries (.lfpack-lib): a zip of compiled programs. This file holds the manifest
// (library.json inside the zip) and the version rules, so main and the renderer can read them without the engine.
import { z } from 'zod';
import type { DataType } from '../types/datatype';
import { isWinAbsPath } from './paths';
import { dataTypeSchema, SEMVER } from './schema';

export const PACKLIB_EXT = '.lfpack-lib';
export const PACKLIB_FORMAT = 'labflow.packed-library';
export const PACKLIB_FORMAT_VERSION = 1;
export const MANIFEST_NAME = 'library.json';

export interface PackLibPort { id: string; label: string; type: DataType }
export interface PackLibExport {
  /** Path inside the library, like "scale.lfp" or "filters/low.lfp". Callers use `<library>/<path>`. */
  path: string;
  name: string;
  description: string;
  connector: { inputs: PackLibPort[]; outputs: PackLibPort[] };
  icon: { text: string; glyph: string };
}
export interface PackLibManifest {
  format: typeof PACKLIB_FORMAT;
  version: 1;                      // file format
  name: string;
  libraryVersion: string;          // x.y.z
  minLabFlow: string;              // x.y.z: the oldest LabFlow that can load it
  builtWith: string;               // the LabFlow version that built it
  includeSource: boolean;
  exports: PackLibExport[];
  /** Every program inside, exported or not (paths inside the library). */
  programs: string[];
  /** Node kinds the compiled programs use; checked against the catalog at load. */
  nodeKinds: string[];
}

const portSchema = z.object({ id: z.string(), label: z.string(), type: dataTypeSchema });

export const packLibManifestSchema: z.ZodType<PackLibManifest> = z.object({
  format: z.literal(PACKLIB_FORMAT),
  version: z.literal(1),
  name: z.string().min(1),
  libraryVersion: z.string().regex(SEMVER, 'The library version must look like 1.0.0.'),
  minLabFlow: z.string().regex(SEMVER, 'The minimum LabFlow version must look like 0.1.0.'),
  builtWith: z.string(),
  includeSource: z.boolean(),
  exports: z.array(z.object({
    path: z.string().min(1), name: z.string(), description: z.string(),
    connector: z.object({ inputs: z.array(portSchema), outputs: z.array(portSchema) }),
    icon: z.object({ text: z.string(), glyph: z.string() }),
  })),
  programs: z.array(z.string().min(1)),
  nodeKinds: z.array(z.string()),
});

/** -1, 0 or 1 for two x.y.z versions. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * Checks a manifest's text: the file format first (so a newer file says "update LabFlow"), then the fields,
 * then the minimum LabFlow version, then the version the project asks for.
 */
export function checkManifest(text: string, labflowVersion: string, wantVersion?: string):
  { ok: true; manifest: PackLibManifest } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This packed library is damaged: its library.json is not readable.' };
  }
  const o = raw as { format?: unknown; version?: unknown; name?: unknown; minLabFlow?: unknown };
  if (!raw || typeof raw !== 'object' || o.format !== PACKLIB_FORMAT) return { ok: false, error: 'This file is not a LabFlow packed library.' };
  const name = typeof o.name === 'string' ? o.name : 'This library';
  if (typeof o.version === 'number' && o.version > PACKLIB_FORMAT_VERSION) {
    return { ok: false, error: `${name} was packed by a newer LabFlow (format ${o.version}). Update LabFlow to use it.` };
  }
  if (typeof o.minLabFlow === 'string' && SEMVER.test(o.minLabFlow) && compareVersions(o.minLabFlow, labflowVersion) > 0) {
    return { ok: false, error: `${name} needs LabFlow ${o.minLabFlow} or newer. This is LabFlow ${labflowVersion}. Update LabFlow to use it.` };
  }
  const r = packLibManifestSchema.safeParse(raw);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue.path.length ? `${issue.path.map(String).join('.')}: ` : '';
    return { ok: false, error: `This packed library is damaged: ${where}${issue.message}` };
  }
  const m = r.data;
  if (wantVersion && compareVersions(m.libraryVersion, wantVersion) < 0) {
    return { ok: false, error: `The project needs ${m.name} ${wantVersion} or newer, but this file is version ${m.libraryVersion}.` };
  }
  return { ok: true, manifest: m };
}

/**
 * Splits "/a/b/math.lfpack-lib/scale.lfp" into the library file and the path inside it ('/' separators). A Windows
 * path ("C:\\a\\math.lfpack-lib\\scale.lfp") splits at either separator.
 */
export function splitLibraryPath(abs: string): { library: string; inner: string } | null {
  const win = isWinAbsPath(abs);
  let i = abs.indexOf(`${PACKLIB_EXT}/`);
  if (win) {
    const j = abs.indexOf(`${PACKLIB_EXT}\\`);
    if (j >= 0 && (i < 0 || j < i)) i = j;
  }
  if (i < 0) return null;
  const inner = abs.slice(i + PACKLIB_EXT.length + 1);
  return { library: abs.slice(0, i + PACKLIB_EXT.length), inner: win ? inner.replace(/\\/g, '/') : inner };
}

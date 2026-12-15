// The pack manifest (lfpack.json): its type, its schema and the checks that run before any pack code does.
// Renderer-safe: no Node imports, so main, the engine and the Pack Manager all share these rules.
import { z } from 'zod';

/** The pack API version this LabFlow implements. A pack declares the version it was written for. */
export const ENGINE_API = 1 as const;
/** The manifest file at the root of every pack folder. */
export const MANIFEST_FILE = 'lfpack.json';
/** Ids no pack may take. 'core' is the built-in nodes. */
export const RESERVED_PACK_IDS = ['core', 'labflow', 'sub', 'control'];

export type PackPermission = 'files' | 'network' | 'instruments' | 'native';
export const PACK_PERMISSIONS: readonly PackPermission[] = ['files', 'network', 'instruments', 'native'];

export interface PackManifest {
  id: string; name: string; version: string; engineApi: 1;
  entry: string;   // entry: JS module path in the pack, relative to the pack folder
  description: string; author: string; permissions: PackPermission[];
}

/** Plain words for each permission, shown on the install card and in the Pack Manager. */
export const PERMISSION_TEXT: Record<PackPermission, string> = {
  files: 'Read and write files on this Mac',
  network: 'Connect to the network',
  instruments: 'Open and talk to instruments',
  native: 'Load native libraries (code outside LabFlow)',
};

const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** True for a path that stays inside its folder: relative, no '..' segment, no backslashes, no drive. */
export function isInsidePath(rel: string): boolean {
  if (!rel || rel.startsWith('/') || rel.includes('\\') || /^[A-Za-z]:/.test(rel)) return false;
  return rel.split('/').every((seg) => seg !== '..' && seg !== '');
}

const manifestSchema = z.object({
  id: z.string().regex(ID_RE, 'use 2 to 40 lowercase letters, digits or dashes, starting with a letter')
    .refine((id) => !RESERVED_PACK_IDS.includes(id), { message: 'is reserved' }),
  name: z.string().trim().min(1, 'is empty').max(80, 'is longer than 80 characters'),
  version: z.string().regex(VERSION_RE, 'use a version like 1.0.0'),
  engineApi: z.literal(ENGINE_API),
  entry: z.string().refine(isInsidePath, { message: 'must be a path inside the pack folder' })
    .refine((p) => /\.(m?js|ts)$/.test(p), { message: 'must be a .js, .mjs or .ts module' }),
  description: z.string().max(500, 'is longer than 500 characters'),
  author: z.string().trim().min(1, 'is empty').max(120, 'is longer than 120 characters'),
  permissions: z.array(z.enum(PACK_PERMISSIONS as [PackPermission, ...PackPermission[]]))
    .refine((a) => new Set(a).size === a.length, { message: 'lists a permission twice' }),
});

export type ManifestResult = { ok: true; manifest: PackManifest } | { ok: false; error: string };

/** The message for a pack written for another engine API. */
export function engineApiError(id: string, api: unknown): string {
  return `Pack ${id} needs LabFlow engine API ${String(api)}. This LabFlow supports API ${ENGINE_API}. `
    + `Update LabFlow, or install a version of the pack made for API ${ENGINE_API}.`;
}

/**
 * Validates parsed lfpack.json content. The engine API is checked first, so a pack from a newer
 * LabFlow gets the "update LabFlow" message rather than a field error. Unknown fields are dropped.
 */
export function parseManifest(raw: unknown): ManifestResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: `${MANIFEST_FILE}: must be a JSON object` };
  const o = raw as Record<string, unknown>;
  if (o.engineApi !== undefined && o.engineApi !== ENGINE_API) {
    const id = typeof o.id === 'string' && ID_RE.test(o.id) ? o.id : '(unnamed)';
    return { ok: false, error: engineApiError(id, o.engineApi) };
  }
  if (typeof o.id === 'string' && RESERVED_PACK_IDS.includes(o.id)) {
    return { ok: false, error: `${MANIFEST_FILE}: id: "${o.id}" is reserved for the built-in nodes` };
  }
  const r = manifestSchema.safeParse(raw);
  if (r.success) return { ok: true, manifest: r.data as PackManifest };
  const issue = r.error.issues[0];
  const where = issue.path.length ? `${issue.path.map(String).join('.')}: ` : '';
  const msg = issue.code === 'invalid_type' && issue.input === undefined ? 'is missing' : issue.message;
  return { ok: false, error: `${MANIFEST_FILE}: ${where}${msg}` };
}

/** Parses lfpack.json text. */
export function parseManifestText(text: string): ManifestResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `${MANIFEST_FILE} is not valid JSON: ${(e as Error).message}` };
  }
  return parseManifest(raw);
}

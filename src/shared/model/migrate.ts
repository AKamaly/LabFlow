// File format versions and migrations. Every LabFlow file is JSON with `format` and `version`. Before a
// file is validated, upgradeDoc walks it from its version to the current one through registered step migrations
// (v1 to v2, v2 to v3, ...), so a schema change only adds one function here. A file from a newer LabFlow is refused
// with a plain message. Saving writes the current version, so an upgraded file stays upgraded once saved.
// The spec lives in docs/file-format.md. No Node or Electron imports: this runs in the renderer too.

/** The version LabFlow writes for each file format. Bump one only together with a migration to it. */
export const FORMAT_VERSIONS = {
  'labflow.program': 1,
  'labflow.project': 1,
  'labflow.globals': 1,
  'labflow.type': 1,
  'labflow.class': 1,
  'labflow.poly': 1,
  'labflow.control': 1,
} as const;

export type FileFormat = keyof typeof FORMAT_VERSIONS;

/** A parsed file before validation: plain JSON. */
export type RawDoc = Record<string, unknown> & { format?: unknown; version?: unknown };

/**
 * One step: takes a document at version `from` and returns it at `from + 1`. It may change the object it gets (the
 * caller hands it a private copy); upgradeDoc sets `version` afterwards, so a step need not.
 */
export type Migration = (doc: RawDoc) => RawDoc;

/** format -> from-version -> step. Empty today: version 1 is the only version so far. */
const MIGRATIONS = new Map<string, Map<number, Migration>>();

/**
 * Registers the step from `from` to `from + 1` for `format`. Returns a function that removes it again (tests use it
 * to prove the path with a test-only step). Registering the same step twice is a programming error.
 */
export function registerMigration(format: string, from: number, step: Migration): () => void {
  let steps = MIGRATIONS.get(format);
  if (!steps) MIGRATIONS.set(format, (steps = new Map()));
  if (steps.has(from)) throw new Error(`A migration for ${format} from version ${from} is already registered.`);
  steps.set(from, step);
  return () => {
    if (steps!.get(from) === step) steps!.delete(from);
  };
}

export type UpgradeResult =
  | { ok: true; doc: RawDoc; from: number | null }
  | { ok: false; reason: 'newer' | 'older'; version: number };

/**
 * Brings `raw` to the current version of `format`. A document without a whole-number version is passed through
 * untouched (`from: null`), so the schema reports it as it always did. `current` defaults to FORMAT_VERSIONS.
 */
export function upgradeDoc(raw: RawDoc, format: string, current = (FORMAT_VERSIONS as Record<string, number>)[format] ?? 1): UpgradeResult {
  const version = raw.version;
  if (typeof version === 'number' && version > current) return { ok: false, reason: 'newer', version };
  if (typeof version !== 'number' || !Number.isInteger(version)) return { ok: true, doc: raw, from: null };
  if (version === current) return { ok: true, doc: raw, from: version };
  const steps = MIGRATIONS.get(format);
  let doc: RawDoc = structuredClone(raw);
  for (let v = version; v < current; v++) {
    const step = steps?.get(v);
    if (!step) return { ok: false, reason: 'older', version };
    doc = step(doc);
    doc.version = v + 1;
  }
  return { ok: true, doc, from: version };
}

/** The user-facing message for a failed upgrade. `noun` is "program", "class", "type definition" and so on. */
export function upgradeError(noun: string, r: Extract<UpgradeResult, { ok: false }>): string {
  return r.reason === 'newer'
    ? `This ${noun} was saved by a newer LabFlow (format ${r.version}). Update LabFlow to open it.`
    : `This ${noun} uses format ${r.version}, which this LabFlow cannot upgrade.`;
}

/**
 * The one call a parser makes: upgrade, or the error message. Parsers check `format` first, then call this, then
 * validate `doc` with their schema.
 */
export function upgradeFile(raw: unknown, format: FileFormat | string, noun: string): { ok: true; doc: unknown } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: true, doc: raw };
  const r = upgradeDoc(raw as RawDoc, format);
  return r.ok ? { ok: true, doc: r.doc } : { ok: false, error: upgradeError(noun, r) };
}

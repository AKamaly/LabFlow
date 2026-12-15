// Loads pack folders into a NodeRegistry (and a ControlRegistry). Runs in the engine process (Node).
//
// Isolation, in order of when it applies:
// - Before any pack code runs: the manifest is validated, the engine API is checked, disabled packs are skipped,
//   and the entry must be a file inside the pack folder (symlinks resolved).
// - While the entry loads: a throw, a rejected promise or a hang (timeout) fails that pack only.
// - Before registering: every node and control is validated and namespaced '<packId>/<name>'. A pack can only
//   claim kinds in its own namespace, so it can never replace a core node or another pack's node.
//   Registration is all or nothing.
// - Permissions: a node whose effects need a permission the manifest does not declare fails the load, and a pack
//   without 'instruments' gets a NodeContext whose `sessions` refuses every call.
// - At run time: a pack node that throws a non-Error value is turned into an Error that names the node.
// Packs still run in the engine process with Node's full API (that is what the install card warns about).
// The engine can be restarted from main to drop every pack module (see PackHost for in-process reload).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CATEGORIES, type NodeContext, type NodeDef, type NodeRegistry, type PortDef, type SessionPoolLike } from '../registry';
import { isInsidePath, MANIFEST_FILE, parseManifest, parseManifestText, type PackManifest, type PackPermission } from './manifest';
import { makeSdk, type ControlKindDef } from './sdk';

export interface RegisteredControl { def: ControlKindDef; pack: string; dir: string; componentPath: string }

/** Control kinds that packs add to the panel. The renderer sees them through describeControls(). */
export class ControlRegistry {
  private entries = new Map<string, RegisteredControl>();

  register(entry: RegisteredControl): void {
    if (this.entries.has(entry.def.kind)) throw new Error(`Control kind "${entry.def.kind}" is already registered.`);
    this.entries.set(entry.def.kind, entry);
  }

  get(kind: string): RegisteredControl | undefined {
    return this.entries.get(kind);
  }

  list(): RegisteredControl[] {
    return [...this.entries.values()];
  }

  unregister(kind: string): boolean {
    return this.entries.delete(kind);
  }
}

export interface LoadOptions {
  /** Pack ids not to load. Their manifests are read, their code never runs. */
  disabled?: Iterable<string>;
  /** Where pack control kinds go. Without it, controls are still validated but not kept. */
  controls?: ControlRegistry;
  /** How long an entry module may take to load and return its pack. Default 10 s. */
  timeoutMs?: number;
}

export interface LoadResult {
  loaded: PackManifest[];
  failed: { dir: string; error: string }[];
  /** Packs skipped because they are disabled (manifest valid, code not run). */
  disabled: PackManifest[];
}

/** LoadResult plus the folder each pack came from. */
export interface DetailedLoadResult {
  loaded: { manifest: PackManifest; dir: string }[];
  failed: { dir: string; error: string }[];
  disabled: { manifest: PackManifest; dir: string }[];
}

const DEFAULT_TIMEOUT_MS = 10_000;
const KIND_PART = /^[A-Za-z][A-Za-z0-9._-]*$/;
const EFFECTS: NodeDef['effects'][] = ['pure', 'io', 'ui', 'instrument'];

class PackError extends Error {}

/**
 * Loads each pack folder in `dirs` into `reg`. `dirs` is in priority order: when two folders hold the same pack id,
 * the first one wins and the later one is listed in `failed`. Pass project packs before user packs.
 */
export async function loadPacks(dirs: string[], reg: NodeRegistry, opts: LoadOptions = {}): Promise<LoadResult> {
  const r = await loadPacksDetailed(dirs, reg, opts);
  return { loaded: r.loaded.map((x) => x.manifest), failed: r.failed, disabled: r.disabled.map((x) => x.manifest) };
}

export async function loadPacksDetailed(dirs: string[], reg: NodeRegistry, opts: LoadOptions = {}): Promise<DetailedLoadResult> {
  const out: DetailedLoadResult = { loaded: [], failed: [], disabled: [] };
  const disabled = new Set(opts.disabled ?? []);
  const seen = new Map<string, string>();
  for (const dir of dirs) {
    try {
      const manifest = readManifest(dir);
      const first = seen.get(manifest.id);
      if (first !== undefined) throw new PackError(`Pack ${manifest.id} is already loaded from ${first}, which takes priority. This copy was skipped.`);
      if (disabled.has(manifest.id)) {
        out.disabled.push({ manifest, dir });
        continue;
      }
      seen.set(manifest.id, dir);
      try {
        await loadOne(dir, manifest, reg, opts);
      } catch (e) {
        seen.delete(manifest.id);
        throw e;
      }
      out.loaded.push({ manifest, dir });
    } catch (e) {
      out.failed.push({ dir, error: e instanceof PackError ? e.message : `Pack in ${dir} failed: ${String((e as Error)?.message ?? e)}` });
    }
  }
  return out;
}

/** Reads and validates a folder's lfpack.json. Throws PackError with a user-facing message. */
export function readManifest(dir: string): PackManifest {
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR') {
      throw new PackError(`This folder has no ${MANIFEST_FILE}, so it is not a LabFlow pack.`);
    }
    throw new PackError(`${MANIFEST_FILE} could not be read: ${(e as Error).message}`);
  }
  const r = parseManifestText(text);
  if (!r.ok) throw new PackError(r.error);
  return r.manifest;
}

/** The entry module's absolute path, checked to be a file inside the pack folder after resolving symlinks. */
export function resolveEntry(dir: string, manifest: PackManifest): string {
  if (!isInsidePath(manifest.entry)) throw new PackError(`${MANIFEST_FILE}: entry: must be a path inside the pack folder`);
  const abs = path.join(dir, manifest.entry);
  let real: string;
  try {
    real = fs.realpathSync(abs);
  } catch {
    throw new PackError(`Pack ${manifest.id}: entry file ${manifest.entry} is missing.`);
  }
  const root = fs.realpathSync(dir);
  if (!real.startsWith(root + path.sep)) throw new PackError(`${MANIFEST_FILE}: entry: must be a path inside the pack folder`);
  if (!fs.statSync(real).isFile()) throw new PackError(`Pack ${manifest.id}: entry ${manifest.entry} is not a file.`);
  return real;
}

async function loadOne(dir: string, manifest: PackManifest, reg: NodeRegistry, opts: LoadOptions): Promise<void> {
  const entry = resolveEntry(dir, manifest);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // The mtime query makes a reinstalled pack's entry load fresh instead of from the module cache.
  const url = `${pathToFileURL(entry).href}?v=${Math.floor(fs.statSync(entry).mtimeMs)}`;
  const definition = await withTimeout((async () => {
    let mod: { default?: unknown };
    try {
      mod = (await import(/* @vite-ignore */ url)) as { default?: unknown };
    } catch (e) {
      throw new PackError(`Pack ${manifest.id} could not start: ${errorText(e)}`);
    }
    let def = mod.default;
    if (typeof def === 'function') {
      try {
        def = await (def as (sdk: unknown) => unknown)(makeSdk(manifest));
      } catch (e) {
        throw new PackError(`Pack ${manifest.id} could not start: ${errorText(e)}`);
      }
    }
    return def;
  })(), timeoutMs, `Pack ${manifest.id} did not finish loading within ${timeoutMs / 1000} s.`);

  registerDefinition(definition, manifest, dir, reg, opts.controls);
}

/**
 * Registers a pack whose code is already imported: a pack inside the LabFlow repo (packs/<id>/) that the
 * app bundles. Same checks, namespacing, permissions and all-or-nothing rule as loadPacks. `dir` is the pack folder,
 * needed only when the pack has controls (their component files are served from it).
 * Throws an Error with the same message loadPacks would list in `failed`.
 */
export function registerBundledPack(manifestRaw: unknown, definition: unknown, reg: NodeRegistry,
  opts: { dir?: string; controls?: ControlRegistry; disabled?: Iterable<string> } = {}): { manifest: PackManifest; status: 'loaded' | 'disabled' } {
  const m = parseManifest(manifestRaw);
  if (!m.ok) throw new Error(m.error);
  if (new Set(opts.disabled ?? []).has(m.manifest.id)) return { manifest: m.manifest, status: 'disabled' };
  try {
    registerDefinition(definition, m.manifest, opts.dir ?? '', reg, opts.controls);
  } catch (e) {
    throw new Error((e as Error).message);
  }
  return { manifest: m.manifest, status: 'loaded' };
}

function registerDefinition(definition: unknown, manifest: PackManifest, dir: string, reg: NodeRegistry, ctlReg: ControlRegistry | undefined): void {
  const { nodes, controls } = validateDefinition(definition, manifest, dir);
  for (const def of nodes) {
    if (reg.get(def.kind)) throw new PackError(`Pack ${manifest.id}: node ${def.kind} is already registered by pack ${reg.packOf(def.kind)}.`);
  }
  for (const c of controls) {
    if (ctlReg?.get(c.def.kind)) throw new PackError(`Pack ${manifest.id}: control ${c.def.kind} is already registered.`);
  }
  for (const def of nodes) reg.register(def, manifest.id);
  for (const c of controls) ctlReg?.register(c);
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new PackError(message)), ms); });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Applies the '<packId>/' prefix, or checks it when the author wrote it. */
function namespaced(kind: unknown, id: string, what: string): string {
  if (typeof kind !== 'string') throw new PackError(`Pack ${id}: a ${what} has no kind.`);
  const parts = kind.split('/');
  if (parts.length === 2 && parts[0] !== id) throw new PackError(`Pack ${id}: ${what} ${kind}: kinds must start with "${id}/".`);
  const name = parts.length === 2 ? parts[1] : parts[0];
  if (parts.length > 2 || !KIND_PART.test(name)) {
    throw new PackError(`Pack ${id}: ${what} kind "${kind}" must be a letter followed by letters, digits, dots, dashes or underscores.`);
  }
  return `${id}/${name}`;
}

function validatePorts(v: unknown, label: string): string | null {
  if (typeof v === 'function') return null;
  if (!Array.isArray(v)) return `${label} must be a list of ports or a function of the config`;
  for (const p of v as PortDef[]) {
    if (!isObj(p) || !nonEmpty(p.id) || typeof p.label !== 'string' || !isObj(p.type)) return `every ${label.slice(0, -1)} needs an id, a label and a type`;
  }
  return null;
}

/** The permission a node's effects need, as the message names it. Null when none is needed. */
function missingPermission(effects: NodeDef['effects'], perms: Set<PackPermission>): string | null {
  if (effects === 'instrument' && !perms.has('instruments')) return '"instruments" permission';
  if (effects === 'io' && !perms.has('files') && !perms.has('network') && !perms.has('native')) return '"files", "network" or "native" permission';
  return null;
}

function validateDefinition(definition: unknown, manifest: PackManifest, dir: string): { nodes: NodeDef<any>[]; controls: RegisteredControl[] } {
  const id = manifest.id;
  if (!isObj(definition)) {
    throw new PackError(`Pack ${id}: the entry module has no default export. Export definePack({ nodes }) or a function that returns it.`);
  }
  if (definition.dataTypes !== undefined) throw new PackError(`Pack ${id}: packs cannot add data types in engine API 1.`);
  if (!Array.isArray(definition.nodes)) throw new PackError(`Pack ${id}: the pack has no nodes list.`);
  if (definition.controls !== undefined && !Array.isArray(definition.controls)) throw new PackError(`Pack ${id}: controls must be a list.`);
  const perms = new Set(manifest.permissions);
  const kinds = new Set<string>();

  const nodes = (definition.nodes as unknown[]).map((raw) => {
    if (!isObj(raw)) throw new PackError(`Pack ${id}: every node must be an object.`);
    const kind = namespaced(raw.kind, id, 'node');
    const bad = (msg: string): never => { throw new PackError(`Pack ${id}: node ${kind}: ${msg}.`); };
    if (kinds.has(kind)) bad('this kind appears twice');
    kinds.add(kind);
    if (!nonEmpty(raw.title)) bad('title is empty');
    if (!(CATEGORIES as string[]).includes(raw.category as string)) bad(`category "${String(raw.category)}" is not a LabFlow category`);
    if (!Array.isArray(raw.aliases) || !raw.aliases.every((a) => typeof a === 'string')) bad('aliases must be a list of text');
    if (!nonEmpty(raw.glyph)) bad('glyph is empty');
    const inErr = validatePorts(raw.inputs, 'inputs') ?? validatePorts(raw.outputs, 'outputs');
    if (inErr) bad(inErr);
    if (raw.config !== undefined && typeof (raw.config as { safeParse?: unknown })?.safeParse !== 'function') bad('config must be a zod schema (use lf.z)');
    if (!EFFECTS.includes(raw.effects as NodeDef['effects'])) bad(`effects must be one of ${EFFECTS.join(', ')}`);
    if (!nonEmpty(raw.doc)) bad('doc is empty');
    if (typeof raw.evaluate !== 'function') bad('evaluate must be a function');
    const need = missingPermission(raw.effects as NodeDef['effects'], perms);
    if (need) throw new PackError(`Pack ${id}: node ${kind} has effects "${String(raw.effects)}", which needs the ${need} in ${MANIFEST_FILE}.`);
    return wrapNode(raw as unknown as NodeDef<any>, kind, id, perms);
  });

  const ctlKinds = new Set<string>();
  const controls = ((definition.controls ?? []) as unknown[]).map((raw): RegisteredControl => {
    if (!isObj(raw)) throw new PackError(`Pack ${id}: every control must be an object.`);
    const kind = namespaced(raw.kind, id, 'control');
    const bad = (msg: string): never => { throw new PackError(`Pack ${id}: control ${kind}: ${msg}.`); };
    if (ctlKinds.has(kind)) bad('this kind appears twice');
    ctlKinds.add(kind);
    if (!nonEmpty(raw.title)) bad('title is empty');
    if (!nonEmpty(raw.group)) bad('group is empty');
    const roles = raw.roles;
    if (!Array.isArray(roles) || !roles.length || !roles.every((r) => r === 'control' || r === 'indicator')) bad('roles must list "control", "indicator" or both');
    const d = raw.defaults;
    if (!isObj(d)) return bad('defaults are missing');
    if (!(roles as string[]).includes(d.role as string)) bad('defaults.role must be one of its roles');
    if (typeof d.showLabel !== 'boolean') bad('defaults.showLabel must be true or false');
    if (!(typeof d.w === 'number' && d.w > 0 && typeof d.h === 'number' && d.h > 0)) bad('defaults.w and defaults.h must be positive numbers');
    if (!isObj(d.type) || typeof d.type.k !== 'string') bad('defaults.type must be a LabFlow data type');
    if (!isObj(d.props)) bad('defaults.props must be an object');
    if (typeof raw.component !== 'string' || !isInsidePath(raw.component)) return bad('component must be a path inside the pack folder');
    if (!dir) bad('a pack with controls needs its folder');
    const componentPath = path.join(dir, raw.component);
    if (!fs.existsSync(componentPath)) bad(`component file ${raw.component} is missing`);
    const def: ControlKindDef = Object.freeze({ kind, title: raw.title as string, group: raw.group as string,
      roles: [...(roles as ControlKindDef['roles'])], defaults: structuredClone(d) as ControlKindDef['defaults'], component: raw.component });
    return { def, pack: id, dir, componentPath };
  });
  return { nodes, controls };
}

function denySessions(id: string): SessionPoolLike {
  const no = (): never => { throw new Error(`Pack ${id} does not have the "instruments" permission.`); };
  const reject = async (): Promise<never> => no();
  return { open: reject, query: reject, write: reject, read: reject, close: reject, closeAll: reject, clear: reject, discover: reject, info: no };
}

function asError(e: unknown, kind: string): unknown {
  return e instanceof Error ? e : new Error(`${kind}: ${String(e)}`);
}

/** A frozen copy of the pack's def with its namespaced kind and a guarded evaluate. */
function wrapNode(raw: NodeDef<any>, kind: string, id: string, perms: Set<PackPermission>): NodeDef<any> {
  const deny = perms.has('instruments') ? null : denySessions(id);
  const inner = raw.evaluate;
  const evaluate: NodeDef<any>['evaluate'] = (inputs, ctx, config) => {
    const c: NodeContext = deny ? { ...ctx, sessions: deny } : ctx;
    let out: ReturnType<NodeDef<any>['evaluate']>;
    try {
      out = inner.call(raw, inputs, c, config);
    } catch (e) {
      throw asError(e, kind);
    }
    if (out && typeof (out as Promise<unknown>).then === 'function') {
      return (out as Promise<Record<string, unknown>>).then(undefined, (e: unknown) => { throw asError(e, kind); });
    }
    return out;
  };
  return Object.freeze({ ...raw, kind, aliases: [...raw.aliases], evaluate });
}

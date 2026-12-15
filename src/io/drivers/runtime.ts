// Runs driver operations on an instrument session: fills templates, sends the lines, parses the reply,
// and remembers which driver each session uses (chosen by its *IDN? reply).
import type { SessionPoolLike } from '../../engine/registry';
import { LIBRARY_FILES } from './library';
import { parseDriver, type Driver, type DriverClass, type DriverOp, type ParseKind } from './schema';

/** A class-node failure with its LabFlow error code. */
export class DriverError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

export const NO_DRIVER = 5601;
export const NO_OPERATION = 5602;
export const BAD_REPLY = 5603;
export const BAD_VALUE = 5604;

// ---- the driver library ----------------------------------------------------

function loadBuiltins(): Driver[] {
  const out: Driver[] = [];
  for (const [file, data] of Object.entries(LIBRARY_FILES)) {
    const d = parseDriver(data, file);
    if ('error' in d) throw new Error(`Built-in driver ${d.error}`);
    out.push(d);
  }
  return out;
}

let library: Driver[] | undefined;

/** Every driver LabFlow knows: the shipped ones plus any added at run time. */
export function driverLibrary(): Driver[] {
  library ??= loadBuiltins();
  return library;
}

/** Adds drivers (a project's own, or a test's). They are tried before the shipped ones. */
export function addDrivers(drivers: Driver[]): void {
  library = [...drivers, ...driverLibrary()];
}

/** Back to the shipped drivers only. */
export function resetDriverLibrary(): void {
  library = undefined;
}

/** The first driver of `cls` whose pattern matches the *IDN? reply (case-insensitive). Catch-all drivers go last. */
export function matchDriver(idn: string, cls: DriverClass, drivers: Driver[] = driverLibrary()): Driver | null {
  const candidates = drivers.filter((d) => d.class === cls);
  const ordered = [...candidates.filter((d) => !d.fallback), ...candidates.filter((d) => d.fallback)];
  return ordered.find((d) => new RegExp(d.match.idn, 'i').test(idn)) ?? null;
}

// ---- per-session binding -----------------------------------------------------

interface Binding { idn: string; drivers: Map<DriverClass, Driver | null>; state: Record<string, unknown> }
const bindings = new WeakMap<object, Map<string, Binding>>();

function bindingsOf(pool: SessionPoolLike): Map<string, Binding> {
  let m = bindings.get(pool);
  if (!m) bindings.set(pool, (m = new Map()));
  return m;
}

function bind(pool: SessionPoolLike, id: string, idn: string): Binding {
  const b: Binding = { idn, drivers: new Map(), state: {} };
  bindingsOf(pool).set(id, b);
  return b;
}

/**
 * Called by instr.open: when the session's *IDN? is already known (simulators, or a cached reply), the
 * drivers are picked now. Otherwise the first class node on the session asks *IDN? once.
 */
export function noteOpenedSession(pool: SessionPoolLike, id: string): void {
  try {
    const idn = pool.info(id).idn;
    if (idn) bind(pool, id, idn.trim());
  } catch {
    /* not a session we can describe; the class node will ask */
  }
}

/** The driver of `cls` for a session, asking *IDN? once if needed. Throws code 5601 when none matches. */
export async function driverFor(pool: SessionPoolLike, id: string, cls: DriverClass, signal: AbortSignal): Promise<{ driver: Driver; state: Record<string, unknown>; idn: string }> {
  let b = bindingsOf(pool).get(id);
  if (!b) {
    let idn: string | undefined;
    try { idn = pool.info(id).idn; } catch { /* ask below */ }
    if (!idn) idn = await pool.query(id, '*IDN?', signal);
    b = bind(pool, id, idn.trim());
  }
  if (!b.drivers.has(cls)) b.drivers.set(cls, matchDriver(b.idn, cls));
  const driver = b.drivers.get(cls);
  if (!driver) throw new DriverError(NO_DRIVER, `No ${cls} driver matches '${b.idn}'`);
  return { driver, state: b.state, idn: b.idn };
}

// ---- templates and replies ---------------------------------------------------

export type Params = Record<string, string | number | boolean | undefined>;

function show(v: string | number | boolean): string {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new DriverError(BAD_VALUE, `${v} is not a value an instrument accepts.`);
    return String(v);
  }
  return String(v);
}

/** Fills `{{name}}` placeholders. Gives null when a placeholder has no value, so that line is left out. */
export function fillTemplate(template: string, params: Params, map: DriverOp['map'] = {}): string | null {
  let missing = false;
  const text = template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => {
    const v = params[name];
    if (v === undefined) {
      missing = true;
      return '';
    }
    const table = map[name];
    if (table) {
      const key = String(v);
      const mapped = table[key] ?? table[key.toLowerCase()];
      if (mapped === undefined) throw new DriverError(BAD_VALUE, `This driver has no value for ${name} "${key}". It knows ${Object.keys(table).join(', ')}.`);
      return mapped;
    }
    return show(v);
  });
  return missing ? null : text;
}

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/;

/** The payload of an IEEE 488.2 block: `#<n><n digits of length><bytes>`, or `#0<bytes>` (indefinite). */
export function blockPayload(text: string): { payload: string; complete: boolean } {
  const start = text.indexOf('#');
  if (start < 0) throw new DriverError(BAD_REPLY, `Expected an IEEE 488.2 block (#...), got '${text.slice(0, 40)}'`);
  const n = Number(text[start + 1]);
  if (!Number.isInteger(n) || text[start + 1] === undefined) throw new DriverError(BAD_REPLY, `Bad IEEE 488.2 block header '${text.slice(start, start + 12)}'`);
  if (n === 0) return { payload: text.slice(start + 2), complete: true };
  const lenText = text.slice(start + 2, start + 2 + n);
  if (!/^\d+$/.test(lenText) || lenText.length < n) {
    if (text.length < start + 2 + n) return { payload: '', complete: false };
    throw new DriverError(BAD_REPLY, `Bad IEEE 488.2 block length '${lenText}'`);
  }
  const len = Number(lenText);
  const body = text.slice(start + 2 + n);
  return { payload: body.slice(0, len), complete: body.length >= len };
}

/** Numbers in a block payload: text such as "1.2e-1,3.4" when it reads as text, else one unsigned byte per sample. */
function blockNumbers(payload: string, scale: number): number[] {
  if (/^[\s\d.eE+,;-]*$/.test(payload) && /\d/.test(payload)) return csvNumbers(payload, scale);
  const out: number[] = [];
  for (let i = 0; i < payload.length; i++) out.push((payload.charCodeAt(i) & 0xff) * scale);
  return out;
}

function csvNumbers(text: string, scale: number): number[] {
  const parts = text.split(/[,;\s]+/).filter((p) => p !== '');
  return parts.map((p) => {
    const v = Number(p);
    if (!Number.isFinite(v)) throw new DriverError(BAD_REPLY, `'${p}' in the reply is not a number`);
    return v * scale;
  });
}

/** Parses a reply as the operation says. */
export function parseReply(text: string, parse: ParseKind = 'text', scale = 1, command = ''): string | number | number[] {
  switch (parse) {
    case 'text': return text;
    case 'number': {
      const m = NUMBER.exec(text);
      if (!m) throw new DriverError(BAD_REPLY, `${command} replied '${text.trim()}', no number`);
      return Number(m[0]) * scale;
    }
    case 'csvNumbers': return csvNumbers(text.trim(), scale);
    case 'ieee488Block': {
      const { payload, complete } = blockPayload(text);
      if (!complete) throw new DriverError(BAD_REPLY, `${command} replied with a cut-short IEEE 488.2 block`);
      return blockNumbers(payload, scale);
    }
  }
}

/**
 * Runs one driver operation. Write lines go first, in order; then the query, if any. A binary block reply
 * can contain the termination byte, which ends a read early, so the rest is read until the block is whole.
 */
export async function runOp(
  pool: SessionPoolLike, id: string, driver: Driver, opName: string, params: Params, signal: AbortSignal,
): Promise<string | number | number[] | undefined> {
  const op = driver.ops[opName];
  if (!op) throw new DriverError(NO_OPERATION, `The ${driver.name ?? driver.class} driver has no '${opName}' operation`);
  for (const line of op.write ?? []) {
    const cmd = fillTemplate(line, params, op.map);
    if (cmd !== null) await pool.write(id, cmd, signal);
  }
  if (op.query === undefined) return undefined;
  const q = fillTemplate(op.query, params, op.map);
  if (q === null) throw new DriverError(NO_OPERATION, `'${opName}' needs a value for every placeholder in ${op.query}`);
  let reply = await pool.query(id, q, signal);
  if (op.parse === 'ieee488Block') {
    for (let guard = 0; guard < 100_000; guard++) {
      if (blockPayload(reply).complete) break;
      reply += '\n' + (await pool.read(id, signal));
    }
  }
  return parseReply(reply, op.parse ?? 'text', op.scale ?? 1, q);
}

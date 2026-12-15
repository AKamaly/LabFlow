// zod schemas for program (.lfp) and project (.lfproj) files, plus parse and serialize.
// The schemas mirror types.ts exactly. Referential checks run in a superRefine.
import { z } from 'zod';
import { FORMAT_VERSIONS, upgradeFile } from './migrate';
import type { DataType } from '../types/datatype';
import {
  FRAME_IN,
  FRAME_OUT,
  type ControlKind,
  type Diagram,
  type DiagramNode,
  type Frame,
  type PanelItem,
  type PanelResize,
  type ProgramDoc,
  type ProjectDoc,
} from './types';

// ---------------------------------------------------------------------------
// Schemas

export const dataTypeSchema: z.ZodType<DataType> = z.lazy(() =>
  z.discriminatedUnion('k', [
    z.object({ k: z.literal('f64') }),
    z.object({ k: z.literal('i32') }),
    z.object({ k: z.literal('u32') }),
    z.object({ k: z.literal('u8') }),
    z.object({ k: z.literal('i16') }),
    z.object({ k: z.literal('u16') }),
    z.object({ k: z.literal('i64') }),
    z.object({ k: z.literal('c128') }),
    z.object({ k: z.literal('i8') }),
    z.object({ k: z.literal('u64') }),
    z.object({ k: z.literal('f32') }),
    z.object({ k: z.literal('ext') }),
    z.object({ k: z.literal('c64') }),
    z.object({ k: z.literal('bool') }),
    z.object({ k: z.literal('string') }),
    z.object({ k: z.literal('path') }),
    z.object({ k: z.literal('time') }),
    z.object({ k: z.literal('array'), of: dataTypeSchema }),
    z.object({ k: z.literal('record'), fields: z.array(z.object({ name: z.string(), type: dataTypeSchema })) }),
    z.object({ k: z.literal('enum'), items: z.array(z.string()) }),
    z.object({ k: z.literal('waveform') }),
    z.object({ k: z.literal('error') }),
    z.object({ k: z.literal('session') }),
    z.object({ k: z.literal('image') }),
    z.object({ k: z.literal('void') }),
    z.object({ k: z.literal('variant') }),
    z.object({ k: z.literal('queue'), of: dataTypeSchema }),
    z.object({ k: z.literal('notifier'), of: dataTypeSchema }),
    z.object({ k: z.literal('semaphore') }),
    z.object({ k: z.literal('userEvent'), of: dataTypeSchema }),
    z.object({ k: z.literal('ref'), path: z.string().min(1) }),
    z.object({ k: z.literal('object'), class: z.string().min(1) }),
    z.object({ k: z.literal('job') }),
  ]),
);

export const CONTROL_KINDS = [
  'numeric', 'slider', 'gauge', 'toggle', 'button', 'led', 'text', 'textArea', 'enum', 'path', 'resource',
  'table', 'array', 'record', 'chart', 'graph', 'xyGraph', 'errorBox', 'label', 'image', 'composite',
  'tab', 'ring', 'listbox', 'multicolumnListbox', 'tree',
  'intensityGraph', 'intensityChart', 'digitalGraph',
] as const satisfies readonly ControlKind[];
export const PANEL_RESIZE_MODES = ['none', 'anchor', 'scale'] as const satisfies readonly PanelResize[];

const portRefSchema = z.object({ node: z.string(), port: z.string() });
const wireSchema = z.object({ id: z.string(), from: portRefSchema, to: portRefSchema });
const noteSchema = z.object({ id: z.string(), x: z.number(), y: z.number(), text: z.string() });
const configSchema = z.record(z.string(), z.unknown()).transform((o) => decodeDocValue(o) as Record<string, unknown>);

export const diagramSchema: z.ZodType<Diagram> = z.lazy(() =>
  z.object({ nodes: z.array(nodeSchema), wires: z.array(wireSchema), notes: z.array(noteSchema) }),
);
export const frameSchema: z.ZodType<Frame> = z.lazy(() =>
  z.object({
    id: z.string(),
    match: z.array(z.string()).optional(),
    isDefault: z.boolean().optional(),
    events: z.array(z.object({ source: z.string(), type: z.enum(['valueChange', 'mouseDown', 'keyDown', 'panelClose', 'user']) })).optional(),
    isTimeout: z.boolean().optional(),
    diagram: diagramSchema,
    config: configSchema.optional(),
  }),
);
export const nodeSchema: z.ZodType<DiagramNode> = z.lazy(() =>
  z.object({
    id: z.string(),
    kind: z.string(),
    x: z.number(),
    y: z.number(),
    w: z.number().optional(),
    h: z.number().optional(),
    label: z.string().optional(),
    config: configSchema,
    frames: z.array(frameSchema).optional(),
  }),
);

export const panelItemSchema: z.ZodType<PanelItem> = z.object({
  id: z.string(),
  kind: z.enum(CONTROL_KINDS),
  role: z.enum(['control', 'indicator']),
  label: z.string(),
  showLabel: z.boolean(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  type: dataTypeSchema,
  value: z.unknown().optional(),
  props: configSchema,
}).transform((p): PanelItem => ({ ...p, value: decodeDocValue(p.value) }));

const ICON_GLYPHS = ['none', 'wave', 'meter', 'gear', 'file', 'check', 'loop'] as const;

export const programSchema: z.ZodType<ProgramDoc> = z
  .object({
    format: z.literal('labflow.program'),
    version: z.literal(FORMAT_VERSIONS['labflow.program']),
    id: z.string(),
    name: z.string(),
    description: z.string(),
    panel: z.object({ width: z.number(), height: z.number(), items: z.array(panelItemSchema), resize: z.enum(PANEL_RESIZE_MODES).optional() }),
    diagram: diagramSchema,
    connector: z.object({ inputs: z.array(z.string()), outputs: z.array(z.string()) }),
    icon: z.object({ text: z.string(), glyph: z.enum(ICON_GLYPHS) }),
    generic: z.boolean().optional(),
    reentrancy: z.enum(['nonReentrant', 'preallocated', 'shared']).optional(),
  })
  .superRefine((doc, ctx) => checkProgramRefs(doc, ctx));

/** A library version: three whole numbers, like 1.4.0. */
export const SEMVER = /^\d+\.\d+\.\d+$/;

export const projectSchema: z.ZodType<ProjectDoc> = z
  .object({
    format: z.literal('labflow.project'),
    version: z.literal(FORMAT_VERSIONS['labflow.project']),
    name: z.string(),
    programs: z.array(z.string()),
    instruments: z.array(z.object({ alias: z.string().min(1), resource: z.string() })),
    databases: z.array(z.object({ alias: z.string().min(1), connection: z.string() })).optional(),
    libraries: z.array(z.object({ path: z.string().min(1), version: z.string().regex(SEMVER).optional() })).optional(),
    globals: z.array(z.string()).optional(),
    strings: z.record(z.string(), z.record(z.string(), z.string())).optional(),
    builds: z.array(z.object({
      name: z.string().min(1), main: z.string().min(1), icon: z.string().optional(), title: z.string(),
      packs: z.array(z.string()), version: z.string().regex(/^\d+(\.\d+){0,2}$/),
    })).optional(),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    doc.instruments.forEach((inst, i) => {
      if (seen.has(inst.alias)) {
        ctx.addIssue({ code: 'custom', path: ['instruments', i, 'alias'], message: `The alias "${inst.alias}" is used twice.` });
      }
      seen.add(inst.alias);
    });
  });

type Path = (string | number)[];
interface IssueSink { addIssue(issue: { code: 'custom'; path: Path; message: string }): void }

function checkProgramRefs(doc: ProgramDoc, ctx: IssueSink): void {
  const items = new Set<string>();
  doc.panel.items.forEach((item, i) => {
    if (items.has(item.id)) ctx.addIssue({ code: 'custom', path: ['panel', 'items', i, 'id'], message: `Panel item id "${item.id}" is used twice.` });
    items.add(item.id);
  });
  (['inputs', 'outputs'] as const).forEach((side) => {
    doc.connector[side].forEach((id, i) => {
      if (!items.has(id)) {
        ctx.addIssue({ code: 'custom', path: ['connector', side, i], message: `The connector names panel item "${id}", which does not exist.` });
      }
    });
  });
  checkDiagram(doc.diagram, ['diagram'], false, items, ctx);
}

function checkDiagram(d: Diagram, path: Path, inFrame: boolean, items: Set<string>, ctx: IssueSink): void {
  const nodes = new Set<string>();
  d.nodes.forEach((n, i) => {
    if (nodes.has(n.id) || n.id === FRAME_IN || n.id === FRAME_OUT) {
      ctx.addIssue({ code: 'custom', path: [...path, 'nodes', i, 'id'], message: `Node id "${n.id}" is used twice or is reserved.` });
    }
    nodes.add(n.id);
    if (n.kind === 'terminal') {
      const item = n.config['item'];
      if (typeof item !== 'string' || !items.has(item)) {
        ctx.addIssue({ code: 'custom', path: [...path, 'nodes', i, 'config', 'item'],
          message: `Terminal ${n.id} points to panel item "${String(item)}", which does not exist.` });
      }
    }
    n.frames?.forEach((f, fi) => checkDiagram(f.diagram, [...path, 'nodes', i, 'frames', fi, 'diagram'], true, items, ctx));
  });
  const wires = new Set<string>();
  d.wires.forEach((w, i) => {
    if (wires.has(w.id)) ctx.addIssue({ code: 'custom', path: [...path, 'wires', i, 'id'], message: `Wire id "${w.id}" is used twice.` });
    wires.add(w.id);
    const fromOk = nodes.has(w.from.node) || (inFrame && w.from.node === FRAME_IN);
    const toOk = nodes.has(w.to.node) || (inFrame && w.to.node === FRAME_OUT);
    if (!fromOk) {
      ctx.addIssue({ code: 'custom', path: [...path, 'wires', i, 'from', 'node'],
        message: `Wire ${w.id} starts at a node that does not exist (${w.from.node}).` });
    }
    if (!toOk) {
      ctx.addIssue({ code: 'custom', path: [...path, 'wires', i, 'to', 'node'],
        message: `Wire ${w.id} goes to a node that does not exist (${w.to.node}).` });
    }
  });
}

// ---------------------------------------------------------------------------
// Parse

export type ParseResult<T> = { ok: true; doc: T } | { ok: false; error: string };

/** `shared values file` is the `.lfglobals` file (src/shared/model/globals.ts). */
export interface FileKind<T> { noun: 'program' | 'project' | 'shared values file'; format: string; schema: z.ZodType<T> }

export function parseFile<T>(text: string, kind: FileKind<T>): ParseResult<T> {
  const invalid = `This file is not a valid LabFlow ${kind.noun}`;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const loc = locateJsonError(text) ?? { pos: 0, reason: (e as Error).message };
    const { line, column } = lineColumn(text, loc.pos);
    return { ok: false, error: `${invalid}: ${loc.reason} (line ${line}, column ${column})` };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw as { format?: unknown }).format !== kind.format) {
    return { ok: false, error: `This file is not a LabFlow ${kind.noun}.` };
  }
  // Older files are upgraded step by step (migrate.ts); newer ones are refused with a plain message.
  const up = upgradeFile(raw, kind.format, kind.noun);
  if (!up.ok) return { ok: false, error: up.error };
  const r = kind.schema.safeParse(up.doc);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue.path.length ? `${issue.path.map(String).join('.')}: ` : '';
    return { ok: false, error: `${invalid}: ${where}${issue.message}` };
  }
  return { ok: true, doc: r.data };
}

export function parseProgram(text: string): ParseResult<ProgramDoc> {
  const r = parseFile(text, { noun: 'program', format: 'labflow.program', schema: programSchema });
  if (r.ok) conformStoredI64(r.doc);
  return r;
}

export function parseProject(text: string): ParseResult<ProjectDoc> {
  return parseFile(text, { noun: 'project', format: 'labflow.project', schema: projectSchema });
}

function lineColumn(text: string, pos: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < pos && i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: pos - lineStart + 1 };
}

/**
 * Finds the first JSON syntax error and its offset. JSON.parse's own messages differ between
 * engine versions and often omit the position, so we scan the text ourselves.
 */
export function locateJsonError(text: string): { pos: number; reason: string } | null {
  let i = 0;
  class Fail extends Error {
    constructor(readonly reason: string, readonly pos: number) {
      super(reason);
    }
  }
  const fail = (reason: string, at = i): never => {
    throw new Fail(reason, at);
  };
  const eofOr = (reason: string) => (i >= text.length ? 'unexpected end of file' : reason);
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++;
  };
  const literal = (word: string) => {
    if (text.startsWith(word, i)) i += word.length;
    else fail(eofOr(`unexpected character '${text[i]}'`));
  };
  const string = () => {
    i++;
    while (i < text.length) {
      const c = text[i];
      if (c === '"') {
        i++;
        return;
      }
      if (c === '\\') {
        const e = text[i + 1];
        if (e === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) fail('bad unicode escape');
          i += 6;
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) i += 2;
        else fail(eofOr('bad escape in text'), i + 1);
        continue;
      }
      if (c < ' ') fail('control character in text');
      i++;
    }
    fail('unexpected end of file');
  };
  const number = () => {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i));
    if (!m || m[0] === '-') fail(eofOr('bad number'));
    i += m![0].length;
  };
  const value = (): void => {
    ws();
    const c = text[i];
    if (c === undefined) fail('unexpected end of file');
    if (c === '{') {
      i++;
      ws();
      if (text[i] === '}') {
        i++;
        return;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(eofOr('expected a property name in double quotes'));
        string();
        ws();
        if (text[i] !== ':') fail(eofOr("expected ':' after the property name"));
        i++;
        value();
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return;
        }
        fail(eofOr("expected ',' or '}'"));
      }
    }
    if (c === '[') {
      i++;
      ws();
      if (text[i] === ']') {
        i++;
        return;
      }
      for (;;) {
        value();
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return;
        }
        fail(eofOr("expected ',' or ']'"));
      }
    }
    if (c === '"') return string();
    if (c === '-' || (c >= '0' && c <= '9')) return number();
    if (c === 't') return literal('true');
    if (c === 'f') return literal('false');
    if (c === 'n') return literal('null');
    fail(`unexpected character '${c}'`);
  };
  try {
    value();
    ws();
    if (i < text.length) fail('unexpected text after the end');
    return null;
  } catch (e) {
    if (e instanceof Fail) return { pos: e.pos, reason: e.reason };
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Values inside documents
//
// JSON has no bigint (i64 values) and no typed arrays (image data). A document stores them as tagged objects:
// - i64: {"$i64": "-5"}, a decimal string, so no digits are lost;
// - Uint8Array (image data): {"$bytes": "<base64>"};
// - other typed arrays: {"$typed": "Float64Array", "v": [numbers]};
// - nothing (a void value) inside a list: {"$void": true} (JSON would make it null).
// encodeDocValue runs on every value and config a document holds before it is written (canonItem, canonDiagram),
// and the schemas run decodeDocValue on the way in, so any file kind built from these pieces keeps them.

const I64_TAG = '$i64';
const BYTES_TAG = '$bytes';
const TYPED_TAG = '$typed';
const VOID_TAG = '$void';
const TYPED_ARRAYS: Record<string, new (a: ArrayLike<number>) => ArrayLike<number>> = {
  Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray,
};

function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** A JSON-safe copy of a value a document holds (bigints and typed arrays become tagged objects). */
export function encodeDocValue(v: unknown): unknown {
  if (typeof v === 'bigint') return { [I64_TAG]: v.toString() };
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? { [VOID_TAG]: true } : encodeDocValue(x)));
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
    if (v instanceof Uint8Array) return { [BYTES_TAG]: bytesToBase64(v) };
    return { [TYPED_TAG]: v.constructor.name, v: Array.from(v as unknown as ArrayLike<number>) };
  }
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = encodeDocValue(x);
    return out;
  }
  return v;
}

/** Turns the tagged objects encodeDocValue wrote back into bigints and typed arrays. */
export function decodeDocValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decodeDocValue);
  if (!isPlainObject(v)) return v;
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === I64_TAG && typeof v[I64_TAG] === 'string' && /^-?\d+$/.test(v[I64_TAG])) {
    return BigInt(v[I64_TAG]);
  }
  if (keys.length === 1 && keys[0] === BYTES_TAG && typeof v[BYTES_TAG] === 'string') {
    try {
      return base64ToBytes(v[BYTES_TAG]);
    } catch {
      return v;
    }
  }
  if (keys.length === 1 && keys[0] === VOID_TAG && v[VOID_TAG] === true) return undefined;
  if (keys.length === 2 && typeof v[TYPED_TAG] === 'string' && Array.isArray(v.v) && TYPED_ARRAYS[v[TYPED_TAG]]) {
    return new TYPED_ARRAYS[v[TYPED_TAG]](v.v as number[]);
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = decodeDocValue(v[k]);
  return out;
}

/** A stored value of type `t` with any i64 held as a plain number or decimal text (older files) made a bigint. */
function conformI64(v: unknown, t: DataType): unknown {
  switch (t.k) {
    case 'i64':
    case 'u64':
      if (typeof v === 'number' && Number.isInteger(v)) return BigInt(v);
      if (typeof v === 'string' && /^-?\d+$/.test(v)) return BigInt(v);
      return v;
    case 'array':
      return Array.isArray(v) ? v.map((x) => conformI64(x, t.of)) : v;
    case 'record': {
      if (!isPlainObject(v)) return v;
      const out: Record<string, unknown> = { ...v };
      for (const f of t.fields) if (f.name in out) out[f.name] = conformI64(out[f.name], f.type);
      return out;
    }
    default:
      return v;
  }
}

function conformDiagramI64(d: Diagram): void {
  for (const n of d.nodes) {
    if (n.kind === 'const' && n.config.value !== undefined) {
      const t = dataTypeSchema.safeParse(n.config.type);
      if (t.success) n.config.value = conformI64(n.config.value, t.data);
    }
    n.frames?.forEach((f) => conformDiagramI64(f.diagram));
  }
}

/** Older files could hold an i64 panel value or constant as a plain number; the engine needs a bigint. */
function conformStoredI64(doc: ProgramDoc): void {
  for (const p of doc.panel.items) p.value = conformI64(p.value, p.type);
  conformDiagramI64(doc.diagram);
}

// ---------------------------------------------------------------------------
// Serialize (2-space indent, fixed key order, trailing newline)

export function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (ArrayBuffer.isView(v)) return v;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) out[k] = sortDeep((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

export function canonType(t: DataType): unknown {
  switch (t.k) {
    case 'array':
      return { k: t.k, of: canonType(t.of) };
    case 'record':
      return { k: t.k, fields: t.fields.map((f) => ({ name: f.name, type: canonType(f.type) })) };
    case 'enum':
      return { k: t.k, items: [...t.items] };
    case 'object':
      return { k: t.k, class: t.class };
    case 'ref':
      return { k: t.k, path: t.path };
    case 'queue':
    case 'notifier':
    case 'userEvent':
      return { k: t.k, of: canonType(t.of) };
    case 'f64': case 'i32': case 'u32': case 'u8': case 'i16': case 'u16': case 'i64': case 'c128':
    case 'i8': case 'u64': case 'f32': case 'ext': case 'c64':
    case 'bool': case 'string': case 'path': case 'time': case 'waveform': case 'error': case 'session':
    case 'image': case 'void': case 'variant': case 'semaphore': case 'job':
      return { k: t.k };
    default: {
      const never: never = t;   // a new DataType kind must say here which of its fields a file keeps
      return never;
    }
  }
}

export function canonDiagram(d: Diagram): unknown {
  return {
    nodes: d.nodes.map(canonNode),
    wires: d.wires.map((w) => ({
      id: w.id,
      from: { node: w.from.node, port: w.from.port },
      to: { node: w.to.node, port: w.to.port },
    })),
    notes: d.notes.map((n) => ({ id: n.id, x: n.x, y: n.y, text: n.text })),
  };
}

function canonNode(n: DiagramNode): unknown {
  const o: Record<string, unknown> = { id: n.id, kind: n.kind, x: n.x, y: n.y };
  if (n.w !== undefined) o.w = n.w;
  if (n.h !== undefined) o.h = n.h;
  if (n.label !== undefined) o.label = n.label;
  o.config = sortDeep(encodeDocValue(n.config));
  if (n.frames !== undefined) o.frames = n.frames.map(canonFrame);
  return o;
}

function canonFrame(f: Frame): unknown {
  const o: Record<string, unknown> = { id: f.id };
  if (f.match !== undefined) o.match = [...f.match];
  if (f.isDefault !== undefined) o.isDefault = f.isDefault;
  if (f.events !== undefined) o.events = f.events.map((e) => ({ source: e.source, type: e.type }));
  if (f.isTimeout !== undefined) o.isTimeout = f.isTimeout;
  o.diagram = canonDiagram(f.diagram);
  if (f.config !== undefined) o.config = sortDeep(encodeDocValue(f.config));
  return o;
}

export function canonItem(p: PanelItem): unknown {
  return {
    id: p.id, kind: p.kind, role: p.role, label: p.label, showLabel: p.showLabel,
    x: p.x, y: p.y, w: p.w, h: p.h, type: canonType(p.type), value: encodeDocValue(p.value), props: sortDeep(encodeDocValue(p.props)),
  };
}

export function serializeProgram(doc: ProgramDoc): string {
  const o = {
    format: doc.format,
    version: doc.version,
    id: doc.id,
    name: doc.name,
    description: doc.description,
    panel: { width: doc.panel.width, height: doc.panel.height, items: doc.panel.items.map(canonItem),
      ...(doc.panel.resize !== undefined ? { resize: doc.panel.resize } : {}) },
    diagram: canonDiagram(doc.diagram),
    connector: { inputs: [...doc.connector.inputs], outputs: [...doc.connector.outputs] },
    icon: { text: doc.icon.text, glyph: doc.icon.glyph },
    ...(doc.generic ? { generic: true } : {}),
    ...(doc.reentrancy !== undefined ? { reentrancy: doc.reentrancy } : {}),
  };
  return JSON.stringify(o, null, 2) + '\n';
}

export function serializeProject(doc: ProjectDoc): string {
  const o = {
    format: doc.format,
    version: doc.version,
    name: doc.name,
    programs: [...doc.programs],
    instruments: doc.instruments.map((x) => ({ alias: x.alias, resource: x.resource })),
    ...(doc.databases?.length ? { databases: doc.databases.map((x) => ({ alias: x.alias, connection: x.connection })) } : {}),
    ...(doc.libraries ? { libraries: doc.libraries.map((l) => (l.version ? { path: l.path, version: l.version } : { path: l.path })) } : {}),
    ...(doc.globals !== undefined ? { globals: [...doc.globals] } : {}),
    ...(doc.strings !== undefined ? { strings: doc.strings } : {}),
    ...(doc.builds !== undefined ? { builds: doc.builds.map((b) => ({
      name: b.name, main: b.main, ...(b.icon !== undefined ? { icon: b.icon } : {}), title: b.title,
      packs: [...b.packs], version: b.version,
    })) } : {}),
  };
  return JSON.stringify(o, null, 2) + '\n';
}

export function newProgram(name: string): ProgramDoc {
  return {
    format: 'labflow.program',
    version: 1,
    id: globalThis.crypto.randomUUID(),
    name,
    description: '',
    panel: { width: 800, height: 600, items: [] },
    diagram: { nodes: [], wires: [], notes: [] },
    connector: { inputs: [], outputs: [] },
    icon: { text: name.slice(0, 8), glyph: 'none' },
    reentrancy: 'nonReentrant',   // like LabVIEW: one instance, so a functional global keeps its value
  };
}

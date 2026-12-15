// Class files (.lfclass): a class is a list of fields plus a list of methods. A method is an ordinary
// program whose first connector input and first connector output carry the object. Single inheritance through
// `parent` (a path relative to the class file). No interfaces in v1.
import { z } from 'zod';
import { registerClassInfo, type DataType } from '../types/datatype';
import { isWinAbsPath, parentDir, resolvePath } from './paths';
import { dataTypeSchema, locateJsonError } from './schema';
import { FORMAT_VERSIONS, upgradeFile } from './migrate';
import type { DiagramNode, PanelItem, ProgramDoc } from './types';

export interface ClassField { name: string; type: DataType; private: boolean }
export interface ClassMethod { name: string; path: string; dynamic: boolean; scope: 'public' | 'private' }
export interface ClassDoc {
  format: 'labflow.class'; version: 1; name: string;
  parent: string | null;   // relative path of the parent .lfclass
  fields: ClassField[];
  methods: ClassMethod[];   // `path` is relative to the class file
}

export const CLASS_EXT = '.lfclass';

const NAME = /^[A-Za-z_][A-Za-z0-9_ ]*$/;

export const classDocSchema: z.ZodType<ClassDoc> = z
  .object({
    format: z.literal('labflow.class'),
    version: z.literal(FORMAT_VERSIONS['labflow.class']),
    name: z.string().min(1),
    parent: z.string().min(1).nullable(),
    fields: z.array(z.object({ name: z.string().regex(NAME, 'A field name starts with a letter and uses letters, digits, spaces or _.'),
      type: dataTypeSchema, private: z.boolean() })),
    methods: z.array(z.object({ name: z.string().regex(NAME, 'A method name starts with a letter and uses letters, digits, spaces or _.'),
      path: z.string().min(1), dynamic: z.boolean(), scope: z.enum(['public', 'private']) })),
  })
  .superRefine((doc, ctx) => {
    const fields = new Set<string>();
    doc.fields.forEach((f, i) => {
      if (fields.has(f.name)) ctx.addIssue({ code: 'custom', path: ['fields', i, 'name'], message: `The field "${f.name}" is listed twice.` });
      fields.add(f.name);
    });
    const methods = new Set<string>();
    doc.methods.forEach((m, i) => {
      if (methods.has(m.name)) ctx.addIssue({ code: 'custom', path: ['methods', i, 'name'], message: `The method "${m.name}" is listed twice.` });
      methods.add(m.name);
      if (!m.path.endsWith('.lfp')) ctx.addIssue({ code: 'custom', path: ['methods', i, 'path'], message: `The method "${m.name}" must point to a .lfp program.` });
    });
  });

/** True when a loaded doc is a class file (the engine receives class docs beside program docs). */
export function isClassDoc(x: unknown): x is ClassDoc {
  return !!x && typeof x === 'object' && (x as { format?: unknown }).format === 'labflow.class';
}

export function parseClass(text: string): { ok: true; doc: ClassDoc } | { ok: false; error: string } {
  const invalid = 'This file is not a valid LabFlow class';
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const loc = locateJsonError(text) ?? { pos: 0, reason: (e as Error).message };
    const before = text.slice(0, loc.pos);
    const line = before.split('\n').length;
    const column = loc.pos - before.lastIndexOf('\n');
    return { ok: false, error: `${invalid}: ${loc.reason} (line ${line}, column ${column})` };
  }
  return checkClass(raw);
}

/** Validates an already-parsed object as a class doc (same messages as parseClass). */
export function checkClass(raw: unknown): { ok: true; doc: ClassDoc } | { ok: false; error: string } {
  if (!isClassDoc(raw)) return { ok: false, error: 'This file is not a LabFlow class.' };
  const up = upgradeFile(raw, 'labflow.class', 'class');   // Migrate.ts
  if (!up.ok) return { ok: false, error: up.error };
  const r = classDocSchema.safeParse(up.doc);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue.path.length ? `${issue.path.map(String).join('.')}: ` : '';
    return { ok: false, error: `This file is not a valid LabFlow class: ${where}${issue.message}` };
  }
  return { ok: true, doc: r.data };
}

export function serializeClass(doc: ClassDoc): string {
  const o = {
    format: doc.format,
    version: doc.version,
    name: doc.name,
    parent: doc.parent,
    fields: doc.fields.map((f) => ({ name: f.name, type: f.type, private: f.private })),
    methods: doc.methods.map((m) => ({ name: m.name, path: m.path, dynamic: m.dynamic, scope: m.scope })),
  };
  return JSON.stringify(o, null, 2) + '\n';
}

export function newClass(name: string, parent: string | null = null): ClassDoc {
  return { format: 'labflow.class', version: 1, name, parent, fields: [], methods: [] };
}

// ---- Paths (no node:path; Windows absolute paths too) --------------------------------------------------------

export function classDir(p: string): string {
  return parentDir(p) || '/';
}

/** Resolves `rel` against folder `dir`; an absolute `rel` wins. Windows paths resolve as in paths.ts. */
export function resolveFrom(dir: string, rel: string): string {
  if (isWinAbsPath(rel) || isWinAbsPath(dir)) return resolvePath(dir, rel);
  const joined = rel.startsWith('/') ? rel : `${dir}/${rel}`;
  const out: string[] = [];
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
}

/** Absolute path of the parent class, or null. */
export function parentPath(classAbs: string, doc: ClassDoc): string | null {
  return doc.parent ? resolveFrom(classDir(classAbs), doc.parent) : null;
}

/** Absolute path of a method's program. */
export function methodPath(classAbs: string, m: ClassMethod): string {
  return resolveFrom(classDir(classAbs), m.path);
}

/** Tells the type system about a class (its parent and fields), so child objects flow into parent inputs. */
export function registerClassDoc(classAbs: string, doc: ClassDoc): void {
  registerClassInfo(classAbs, { name: doc.name, parent: parentPath(classAbs, doc), fields: doc.fields.map((f) => ({ name: f.name, type: f.type })) });
}

/** Registers every class doc in a path-to-doc map (a run's docs hold class files beside programs). */
export function registerClassDocs(docs: Record<string, unknown>): void {
  for (const [path, d] of Object.entries(docs)) {
    if (!isClassDoc(d)) continue;
    const r = checkClass(d);
    if (r.ok) registerClassDoc(path, r.doc);
  }
}

/**
 * Methods a child of this chain can override: every dynamic method up the chain that the child does not
 * already have. `chain` is [the class, its parent, ...].
 */
export function overridableMethods(child: ClassDoc, ancestors: ClassDoc[]): { name: string; from: string }[] {
  const own = new Set(child.methods.map((m) => m.name));
  const out: { name: string; from: string }[] = [];
  const seen = new Set<string>();
  for (const a of ancestors) {
    for (const m of a.methods) {
      if (!m.dynamic || own.has(m.name) || seen.has(m.name)) continue;
      seen.add(m.name);
      out.push({ name: m.name, from: a.name });
    }
  }
  return out;
}

/** A file-safe stem for a method program: "Get Area" becomes "get-area". */
export function methodFileStem(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'method';
}

/**
 * A new method program for `classAbs`: an object control and an object indicator, wired straight through,
 * first on the connector. `extra` adds more connector items (used by Override to copy the parent's).
 */
export function newMethodProgram(classAbs: string, className: string, methodName: string,
  extra: { inputs: PanelItem[]; outputs: PanelItem[] } = { inputs: [], outputs: [] }): ProgramDoc {
  const objType: DataType = { k: 'object', class: classAbs };
  const objItem = (id: string, role: 'control' | 'indicator', y: number): PanelItem => ({
    id, kind: 'record', role, label: role === 'control' ? `${className} in` : `${className} out`, showLabel: true,
    x: role === 'control' ? 16 : 320, y, w: 160, h: 48, type: objType, value: null, props: {},
  });
  const items: PanelItem[] = [objItem('obj', 'control', 16), objItem('objOut', 'indicator', 16)];
  const terminal = (item: string, x: number, y: number): DiagramNode => ({ id: item, kind: 'terminal', x, y, config: { item } });
  const nodes: DiagramNode[] = [terminal('obj', 40, 40), terminal('objOut', 400, 40)];
  const ins = extra.inputs.map((it, i) => ({ ...structuredClone(it), x: 16, y: 80 + i * 48 }));
  const outs = extra.outputs.map((it, i) => ({ ...structuredClone(it), x: 320, y: 80 + i * 48 }));
  for (const it of [...ins, ...outs]) {
    items.push(it);
    nodes.push(terminal(it.id, it.role === 'control' ? 40 : 400, it.y + 24));
  }
  return {
    format: 'labflow.program', version: 1, id: globalThis.crypto.randomUUID(), name: `${className}.${methodName}`,
    description: `Method ${methodName} of ${className}.`,
    panel: { width: 640, height: 400, items },
    diagram: { nodes, wires: [{ id: 'w-obj', from: { node: 'obj', port: 'value' }, to: { node: 'objOut', port: 'value' } }], notes: [] },
    connector: { inputs: ['obj', ...ins.map((i) => i.id)], outputs: ['objOut', ...outs.map((i) => i.id)] },
    icon: { text: methodName.slice(0, 8), glyph: 'none' },
  };
}

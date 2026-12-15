// Test helpers for the structure-kind tests: build program files as they are saved (parsed back through
// parseProgram), compile them with the real node catalog, and run them with the real scheduler.
import { parseProgram, serializeProgram } from '../../shared/model/schema';
import type { Diagram, DiagramNode, Frame, PanelItem, ProgramDoc, Wire } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import type { Clock } from '../clock';
import { compile, type CompileResult } from '../compile';
import type { RunResult } from '../contracts';
import { hostDeps } from '../host-deps';
import { run } from '../scheduler';
import { memIO, type MemIO } from '../test-fixtures';
import type { CompileOptions } from './api';

export const reg = hostDeps().registry;

export const F64: DataType = { k: 'f64' };
export const I32: DataType = { k: 'i32' };
export const STR: DataType = { k: 'string' };
export const BOOL: DataType = { k: 'bool' };
export const list = (of: DataType): DataType => ({ k: 'array', of });

function kindFor(t: DataType, role: 'control' | 'indicator'): PanelItem['kind'] {
  if (t.k === 'bool') return role === 'control' ? 'toggle' : 'led';
  if (t.k === 'string') return 'text';
  if (t.k === 'array') return 'array';
  if (t.k === 'record') return 'record';
  if (t.k === 'enum') return 'enum';
  return 'numeric';
}

export const item = (id: string, role: 'control' | 'indicator', type: DataType, value: unknown, props: Record<string, unknown> = {}): PanelItem =>
  ({ id, kind: kindFor(type, role), role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props });

export const node = (id: string, kind: string, config: Record<string, unknown> = {}, frames?: Frame[], x = 0, y = 0): DiagramNode =>
  (frames ? { id, kind, x, y, config, frames } : { id, kind, x, y, config });
export const term = (itemId: string): DiagramNode => node(itemId, 'terminal', { item: itemId });
export const konst = (id: string, type: DataType, value: unknown): DiagramNode => node(id, 'const', { type, value });

let seq = 0;
/** 'node.port' -> 'node.port'; the port part may hold dots or colons (`@in.sr:sum`). */
export function wire(from: string, to: string): Wire {
  const split = (s: string) => {
    const k = s.indexOf('.');
    return { node: s.slice(0, k), port: s.slice(k + 1) };
  };
  return { id: `w${++seq}`, from: split(from), to: split(to) };
}
export const diagram = (nodes: DiagramNode[], wires: Wire[]): Diagram => ({ nodes, wires, notes: [] });
export const frame = (id: string, d: Diagram, extra: Partial<Frame> = {}): Frame => ({ id, diagram: d, ...extra });

/** A program as it is saved to disk, read back through the file parser. */
export function program(name: string, items: PanelItem[], d: Diagram, connector = { inputs: [] as string[], outputs: [] as string[] },
  extra: Partial<ProgramDoc> = {}): ProgramDoc {
  const doc: ProgramDoc = { format: 'labflow.program', version: 1, id: `t-${name}`, name, description: '',
    panel: { width: 800, height: 600, items }, diagram: d, connector, icon: { text: name.slice(0, 3), glyph: 'none' }, ...extra };
  const parsed = parseProgram(serializeProgram(doc));
  if (!parsed.ok) throw new Error(`${name}: ${parsed.error}`);
  return parsed.doc;
}

/** Compiles `root` from a set of files keyed by absolute path (programs, and .lfpoly objects). */
export function compileDocs(root: string, files: Record<string, unknown>, opts: CompileOptions = {}): CompileResult {
  return compile(root, (p) => files[p] as ProgramDoc | undefined, reg, opts);
}

export async function runDocs(root: string, files: Record<string, unknown>,
  o: { controls?: Record<string, unknown>; clock?: Clock; compile?: CompileOptions; drive?: () => Promise<void> } = {}):
  Promise<{ result: RunResult; io: MemIO }> {
  const c = compileDocs(root, files, o.compile);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const io = memIO(o.controls ?? {});
  const h = run(c.graph, io, `t-${++seq}`, { clock: o.clock });
  if (o.drive) {
    let settled = false;
    void h.done.then(() => {
      settled = true;
    });
    while (!settled) await o.drive();
  }
  return { result: await h.done, io };
}

export function errorsOf(c: CompileResult): string[] {
  return c.ok ? [] : c.errors.map((e) => e.message);
}

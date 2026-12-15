// Find (Cmd+F): searches labels, kinds, constants, notes and panel labels across open programs. Pure.
import type { Diagram, FramePath, ProgramDoc } from '../../shared/model/types';
import { t } from '../i18n';

export type FindField = 'label' | 'kind' | 'constant' | 'note' | 'panel' | 'subprogram';

export interface FindResult {
  docId: string;
  docName: string;
  /** 'node' and 'note' live in `frame` of the diagram; 'panelItem' lives on the panel. */
  target: 'node' | 'note' | 'panelItem';
  frame: FramePath;
  id: string;
  field: FindField;
  /** What the user reads for the row, for example the label or the constant's value. */
  text: string;
  /** A second line: the node kind title, or the panel control kind. */
  detail: string;
}

export interface FindOptions {
  /** Kind id to the title the catalog shows, so "Add" finds `num.add`. */
  titleOf?: (kind: string) => string | undefined;
  limit?: number;
}

function constantText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    try { return JSON.stringify(value); } catch { return ''; }
  }
  return String(value);
}

const has = (hay: string | undefined, q: string): boolean => !!hay && hay.toLowerCase().includes(q);

function* walk(d: Diagram, frame: FramePath): Generator<{ frame: FramePath; node?: Diagram['nodes'][number]; note?: Diagram['notes'][number] }> {
  for (const note of d.notes) yield { frame, note };
  for (const node of d.nodes) {
    yield { frame, node };
    for (const f of node.frames ?? []) yield* walk(f.diagram, frame === '' ? `${node.id}/${f.id}` : `${frame}/${node.id}/${f.id}`);
  }
}

/** Results in document order, panel items first. An empty query finds nothing. */
export function findInDocs(docs: Record<string, ProgramDoc>, query: string, opts: FindOptions = {}): FindResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const limit = opts.limit ?? 200;
  const out: FindResult[] = [];
  for (const [docId, doc] of Object.entries(docs)) {
    for (const it of doc.panel.items) {
      if (has(it.label, q) || has(it.kind, q)) out.push({ docId, docName: doc.name, target: 'panelItem', frame: '', id: it.id, field: 'panel', text: it.label || it.kind, detail: t('find.panel', { role: it.role, kind: it.kind }) });
    }
    for (const hit of walk(doc.diagram, '')) {
      if (hit.note) {
        if (has(hit.note.text, q)) out.push({ docId, docName: doc.name, target: 'note', frame: hit.frame, id: hit.note.id, field: 'note', text: hit.note.text, detail: t('find.note') });
        continue;
      }
      const n = hit.node!;
      if (n.kind === 'terminal') continue;   // Terminals show their panel item's label; the panel item row covers them.
      const title = opts.titleOf?.(n.kind) ?? n.kind;
      const base = { docId, docName: doc.name, target: 'node' as const, frame: hit.frame, id: n.id, detail: title };
      if (has(n.label, q)) out.push({ ...base, field: 'label', text: n.label! });
      else if (n.kind === 'const' && has(constantText(n.config.value), q)) out.push({ ...base, field: 'constant', text: constantText(n.config.value) });
      else if (n.kind === 'sub' && typeof n.config.path === 'string' && has(n.config.path, q)) out.push({ ...base, field: 'subprogram', text: n.config.path });
      else if (has(n.kind, q) || has(title, q)) out.push({ ...base, field: 'kind', text: title });
    }
    if (out.length >= limit) return out.slice(0, limit);
  }
  return out;
}

// Turns a Quick Add or palette pick (or a drop) into ops on the active doc (I1), then selects the new node so the
// next pick connects to it.
import { resolveFrame } from '../../shared/model/apply';
import { baseName, isWinAbsPath, parentDir, resolvePath } from '../../shared/model/paths';
import type { FramePath } from '../../shared/model/types';
import { diagramSelect } from '../diagram/context';
import { inferTypes } from '../diagram/infer';
import { controlCatalogEntries, diagramCatalogEntries, nodeCatalogEntries, subCatalogEntries } from '../palette/catalog';
import { insertEntryOps, preferredSide, selectedPortOf } from '../palette/insert';
import type { CatalogEntry } from '../palette/search';
import { nextTerminalSlot } from '../panel/ops';
import { useCatalog } from '../store/catalog';
import { applyOps, useMirror } from '../store/mirror';
import { compositeOp } from './controls-store';
import { t } from '../i18n';

/** Subprogram entries: the project's other programs, relative to the active program's folder. */
export function subEntries(docId: string | null): CatalogEntry[] {
  const s = useMirror.getState();
  const project = s.project;
  if (!project) return [];
  const projDir = parentDir(project.path);
  const mine = docId ? s.paths[docId] : null;
  const fromDir = mine ? parentDir(mine) : projDir;
  return subCatalogEntries(project.doc.programs
    .filter((rel) => rel.endsWith('.lfp'))
    .map((rel) => resolvePath(projDir, rel))
    .filter((abs) => abs !== mine)
    .map((abs) => ({ path: relativePath(fromDir, abs), name: baseName(abs).replace(/\.lfp$/, '') })));
}

function relativePath(from: string, to: string): string {
  // Windows paths split on either separator (shared/model/paths.ts); the result always uses '/', as saved in files.
  const split = (p: string) => (isWinAbsPath(p) ? p.split(/[\\/]/) : p.split('/')).filter(Boolean);
  const a = split(from);
  const b = split(to);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/') || '.';
}

/** Every entry Quick Add offers: structures, constants, nodes, controls and the project's subprograms. */
export function allEntries(docId: string | null): CatalogEntry[] {
  return [...diagramCatalogEntries(), ...nodeCatalogEntries(useCatalog.getState().catalog.list()), ...controlCatalogEntries(), ...subEntries(docId)];
}

export function entryById(id: string, docId: string | null): CatalogEntry | undefined {
  return allEntries(docId).find((e) => e.id === id);
}

/** The node the next pick connects to: exactly one selected diagram node in this doc. */
function selectedNode(docId: string): { frame: FramePath; id: string } | null {
  const sel = useMirror.getState().selection;
  if (sel.kind !== 'diagram' || sel.docId !== docId) return null;
  const nodes = sel.items.filter((i) => i.type === 'node');
  return nodes.length === 1 ? { frame: nodes[0].frame, id: nodes[0].id } : null;
}

/** The Quick Add hint: which port a pick would connect to. */
export function pickHint(docId: string | null): string | undefined {
  if (!docId) return undefined;
  const s = useMirror.getState();
  const doc = s.docs[docId];
  const node = selectedNode(docId);
  if (!doc || !node) return undefined;
  const catalog = useCatalog.getState().catalog;
  const port = selectedPortOf(doc, node, inferTypes(doc.diagram, catalog, doc.panel.items), (k, c) => catalog.ports(k, c));
  if (!port) return undefined;
  const n = resolveFrame(doc.diagram, port.frame).nodes.find((x) => x.id === port.node);
  const title = n?.kind === 'terminal' ? doc.panel.items.find((i) => i.id === n.config['item'])?.label : catalog.get(n?.kind ?? '')?.title;
  return t('pick.connectsTo', { value: title ?? port.node });
}

/**
 * Places an entry. `drop` is a diagram drop point; otherwise nodes go to the last pointer position on this
 * doc's diagram (or a free terminal spot).
 */
export async function pickEntry(entry: CatalogEntry, drop?: { frame: FramePath; x: number; y: number }): Promise<boolean> {
  const s = useMirror.getState();
  const docId = s.activeDoc;
  if (!docId) {
    s.toast(t('pick.openOrCreateAProgram'));
    return false;
  }
  if (s.running[docId]) {
    s.toast(t('pick.stopTheRunToEdit'), 'bad');
    return false;
  }
  const doc = s.docs[docId];
  const catalog = useCatalog.getState().catalog;
  const ports = (k: string, c: Record<string, unknown>) => catalog.ports(k, c);
  let frame: FramePath = '';
  let at = nextTerminalSlot(doc, 'indicator');
  if (drop) {
    frame = drop.frame;
    at = { x: drop.x, y: drop.y };
  } else if (s.ui.pointer && s.ui.pointer.docId === docId) {
    try {
      resolveFrame(doc.diagram, s.ui.pointer.frame);
      frame = s.ui.pointer.frame;
      at = { x: s.ui.pointer.x, y: s.ui.pointer.y };
    } catch { /* that frame is gone */ }
  }
  const node = selectedNode(docId);
  const selected = selectedPortOf(doc, node, inferTypes(doc.diagram, catalog, doc.panel.items), ports, preferredSide(entry));
  let r;
  try {
    r = insertEntryOps(entry, { doc, frame, at, ports, selected });
  } catch (e) {
    s.toast(e instanceof Error ? e.message : String(e), 'bad');
    return false;
  }
  const ok = await applyOps(docId, r.ops, r.label);
  // A node placed from the keyboard lands a little lower each time, so a chain of picks does not stack.
  if (ok && !drop && s.ui.pointer?.docId === docId && entry.kind !== 'control') {
    useMirror.setState((st) => ({ ui: { ...st.ui, pointer: st.ui.pointer && { ...st.ui.pointer, x: st.ui.pointer.x + 160 } } }));
  }
  // Keep the node a control feeds selected, so several controls feed it in turn.
  if (ok && r.node && !(node && preferredSide(entry) === 'in')) diagramSelect.emit(docId, [r.node]);
  return ok;
}

/** I18: places a composite control (a .lfcontrol of the project) on the active program's panel, as one undo step. */
export async function pickComposite(path: string, role: 'control' | 'indicator'): Promise<boolean> {
  const s = useMirror.getState();
  const docId = s.activeDoc;
  if (!docId) {
    s.toast(t('pick.openOrCreateAProgram'));
    return false;
  }
  if (s.running[docId]) {
    s.toast(t('pick.stopTheRunToEdit'), 'bad');
    return false;
  }
  const base = s.project ? s.project.path : s.paths[docId];
  try {
    const { op, label } = await compositeOp(s.docs[docId], path, role, base ? base.replace(/\/[^/]*$/, '') : null);
    const ok = await applyOps(docId, [op], label);
    if (ok && s.viewMode[docId] === 'diagram') s.setViewMode(docId, 'split');
    return ok;
  } catch (e) {
    s.toast(e instanceof Error ? e.message : String(e), 'bad');
    return false;
  }
}

/** Places a packed library's program (`<library rel>/<program>`, relative to the project) as a subprogram. */
export async function pickLibraryProgram(subPath: string): Promise<boolean> {
  const s = useMirror.getState();
  const docId = s.activeDoc;
  if (!s.project || !docId) {
    s.toast(t('pick.openAProgramInThe'));
    return false;
  }
  const projDir = parentDir(s.project.path);
  const mine = s.paths[docId];
  const fromDir = mine ? parentDir(mine) : projDir;
  const name = baseName(subPath).replace(/\.lfp$/, '');
  const [entry] = subCatalogEntries([{ path: relativePath(fromDir, resolvePath(projDir, subPath)), name }]);
  return entry ? pickEntry(entry) : false;
}

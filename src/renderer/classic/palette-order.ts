// What the Classic palettes hold and in which order. The order follows the arrangement long-time users
// expect (structures first, then lists, records, numbers, logic, text, compare ...); every name is our own.
import { STRUCTURE_KINDS, type StructureKind } from '../diagram/model';
import { STRUCTURE_TITLES } from '../diagram/create';
import type { DataType } from '../../shared/types/datatype';
import type { ControlKind } from '../../shared/model/types';
import type { ControlEntry } from '../palette/catalog';
import type { CatalogEntry } from '../palette/search';
import { t } from '../i18n';

/** Node categories in Classic palette order. Categories not listed follow, A to Z, then Subprograms. */
export const CLASSIC_NODE_ORDER = [
  'Structures', 'Lists', 'Records', 'Math', 'Logic', 'Text', 'Compare', 'Signals', 'Files', 'Timing', 'Dialogs',
  'Errors', 'Program', 'Reports', 'Instruments',
] as const;

/** Structures in Classic palette order. */
export const CLASSIC_STRUCTURE_ORDER: StructureKind[] = ['loop.for', 'loop.while', 'case', 'event', 'sequence'];

/** One thing a Classic palette can place. */
export type PaletteItem =
  | { t: 'entry'; id: string; title: string; glyph: string; entry: CatalogEntry }
  | { t: 'structure'; id: string; title: string; glyph: string; kind: StructureKind }
  | { t: 'const'; id: string; title: string; glyph: string; type: DataType }
  | { t: 'control'; id: string; title: string; glyph: string; control: ControlEntry };

export interface PaletteGroup { name: string; items: PaletteItem[] }

/** Constants sit in the category of their type, as users expect to find them. */
const CONSTANTS: { category: string; title: string; glyph: string; type: DataType }[] = [
  { category: 'Lists', title: t('paletteOrder.listConstant'), glyph: '[ ]', type: { k: 'array', of: { k: 'f64' } } },
  { category: 'Math', title: t('paletteOrder.numberConstant'), glyph: '1.0', type: { k: 'f64' } },
  { category: 'Math', title: t('paletteOrder.integerConstant'), glyph: '1', type: { k: 'i32' } },
  { category: 'Logic', title: t('paletteOrder.trueFalseConstant'), glyph: 'T', type: { k: 'bool' } },
  { category: 'Text', title: t('paletteOrder.textConstant'), glyph: 'abc', type: { k: 'string' } },
  { category: 'Files', title: t('paletteOrder.pathConstant'), glyph: '/', type: { k: 'path' } },
  { category: 'Errors', title: t('paletteOrder.errorConstant'), glyph: '!', type: { k: 'error' } },
];

const STRUCTURE_GLYPHS: Record<StructureKind, string> = { 'loop.for': 'N', 'loop.while': 'i', case: '?', event: '⧗', sequence: '▭' };

function rankOf(order: readonly string[], name: string): number {
  const i = order.indexOf(name);
  return i < 0 ? order.length : i;
}

/** The Classic node palette: categories in Classic order, structures and constants included, nodes A to Z. */
export function nodePaletteGroups(entries: CatalogEntry[], glyphOf: (kind: string) => string = () => ''): PaletteGroup[] {
  const groups = new Map<string, PaletteItem[]>();
  const add = (cat: string, item: PaletteItem) => groups.set(cat, [...(groups.get(cat) ?? []), item]);
  for (const k of CLASSIC_STRUCTURE_ORDER.filter((x) => (STRUCTURE_KINDS as readonly string[]).includes(x))) {
    add('Structures', { t: 'structure', id: `structure:${k}`, title: STRUCTURE_TITLES[k], glyph: STRUCTURE_GLYPHS[k], kind: k });
  }
  const sorted = [...entries].sort((a, b) => a.title.localeCompare(b.title));
  for (const c of CONSTANTS) add(c.category, { t: 'const', id: `const:${c.title}`, title: c.title, glyph: c.glyph, type: c.type });
  for (const e of sorted) {
    if (e.kind === 'control') continue;
    const cat = e.kind === 'sub' ? 'Subprograms' : e.category;
    add(cat, { t: 'entry', id: e.id, title: e.title, glyph: e.kind === 'sub' ? '▣' : glyphOf(e.id), entry: e });
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === 'Subprograms' || b === 'Subprograms') return a === b ? 0 : a === 'Subprograms' ? 1 : -1;
      return rankOf(CLASSIC_NODE_ORDER, a) - rankOf(CLASSIC_NODE_ORDER, b) || a.localeCompare(b);
    })
    .map(([name, items]) => ({ name, items }));
}

/** Control groups in Classic palette order, by control kind. */
export const CLASSIC_CONTROL_GROUPS: { name: string; kinds: ControlKind[] }[] = [
  { name: 'Numbers', kinds: ['numeric', 'slider', 'gauge'] },
  { name: 'Switches and Lights', kinds: ['toggle', 'button', 'led'] },
  { name: 'Text and Paths', kinds: ['text', 'textArea', 'path'] },
  { name: 'Lists and Records', kinds: ['array', 'record', 'errorBox'] },
  { name: 'Tables', kinds: ['table', 'listbox', 'multicolumnListbox', 'tree'] },
  { name: 'Charts and Graphs', kinds: ['chart', 'graph', 'xyGraph', 'intensityGraph', 'intensityChart', 'digitalGraph', 'image'] },
  { name: 'Menus', kinds: ['enum', 'ring'] },
  { name: 'Containers', kinds: ['tab'] },
  { name: 'Instruments', kinds: ['resource'] },
  { name: 'Decorations', kinds: ['label'] },
];

const CONTROL_GLYPHS: Partial<Record<ControlKind, string>> = {
  numeric: '1.23', slider: '⊢', gauge: '◔', toggle: '⏻', button: 'OK', led: '●', text: 'abc', textArea: '¶', path: '/',
  array: '[ ]', record: '{ }', errorBox: '!', table: '▦', chart: '∿', graph: '∿', xyGraph: '⋰', intensityGraph: '▤', intensityChart: '▤', digitalGraph: '⊓', image: '▨', enum: '▾',
  resource: '⌁', label: 'A', tab: '⊓', ring: '▾', listbox: '☰', multicolumnListbox: '▤', tree: '⊢',
};

/** The Classic control palette. Controls first, then indicators, within each group. */
export function controlPaletteGroups(entries: ControlEntry[]): PaletteGroup[] {
  const known = new Set(CLASSIC_CONTROL_GROUPS.flatMap((g) => g.kinds));
  const item = (c: ControlEntry): PaletteItem =>
    ({ t: 'control', id: `control:${c.kind}:${c.role}:${c.path ?? ''}${c.variant ? `:${c.variant}` : ''}`, title: c.title, glyph: CONTROL_GLYPHS[c.kind] ?? '▢', control: c });
  const byRole = (a: ControlEntry, b: ControlEntry) => (a.role === b.role ? 0 : a.role === 'control' ? -1 : 1);
  const groups = CLASSIC_CONTROL_GROUPS.map((g) => ({
    name: g.name,
    items: entries.filter((e) => g.kinds.includes(e.kind)).sort((a, b) => g.kinds.indexOf(a.kind) - g.kinds.indexOf(b.kind) || byRole(a, b)).map(item),
  }));
  const rest = entries.filter((e) => !known.has(e.kind));
  if (rest.length) groups.push({ name: 'More', items: rest.map(item) });
  return groups.filter((g) => g.items.length);
}

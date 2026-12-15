// Builds CatalogEntry lists from the node registry, the project's subprograms and the control kinds.
import type { ControlKind } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef } from '../../engine/registry';
import { STRUCTURE_TITLES } from '../diagram/create';
import { EXTRA_STRUCTURE_TITLES } from '../diagram/structure-extras';
import type { StructureKind } from '../diagram/model';
import type { ExtraStructureKind } from '../diagram/structure-extras';
import type { CatalogEntry } from './search';
import { t } from '../i18n';

export type PaletteGroup = 'Project' | 'Inputs' | 'Outputs' | 'Charts' | 'Lists and Tables' | 'Text' | 'Containers' | 'Decorations';
export const PALETTE_GROUPS: PaletteGroup[] = ['Inputs', 'Outputs', 'Charts', 'Lists and Tables', 'Text', 'Containers', 'Decorations'];

export interface ControlEntry { kind: ControlKind; role: 'control' | 'indicator'; title: string; group: PaletteGroup; aliases: string[];
  /** Composite entries only: the .lfcontrol's project path. */
  path?: string;
  /** A palette variant of the kind (panel/defaults.ts CONTROL_VARIANTS), such as a vertical slider. */
  variant?: string }

const C = (kind: ControlKind, role: ControlEntry['role'], title: string, group: PaletteGroup, aliases: string[] = [], variant?: string): ControlEntry =>
  ({ kind, role, title, group, aliases, ...(variant ? { variant } : {}) });

export const CONTROL_ENTRIES: ControlEntry[] = [
  C('numeric', 'control', t('catalog.numericControl'), 'Inputs', ['number', 'input', 'knob']),
  C('slider', 'control', t('ops.slider'), 'Inputs', ['range']),
  C('slider', 'control', t('catalog.verticalSlider'), 'Inputs', ['range', 'vertical'], 'vertical'),
  C('gauge', 'control', t('defaults.knob'), 'Inputs', ['dial', 'rotary'], 'knob'),
  C('ring', 'control', t('ops.ring'), 'Inputs', ['choice', 'dropdown', 'select']),
  C('ring', 'control', t('defaults.menuRing'), 'Inputs', ['menu', 'pulldown'], 'menu'),
  C('toggle', 'control', t('ops.toggle'), 'Inputs', ['switch', 'boolean']),
  C('button', 'control', t('ops.button'), 'Inputs', ['push', 'latch', 'stop', 'stop button', 'boolean']),
  C('enum', 'control', t('ops.enum'), 'Inputs', ['dropdown', 'menu']),
  C('path', 'control', t('ops.path'), 'Inputs', ['file', 'folder']),
  C('resource', 'control', t('ops.instrument'), 'Inputs', ['resource', 'visa', 'dmm', 'address']),
  C('numeric', 'indicator', t('catalog.numericIndicator'), 'Outputs', ['number', 'display', 'readout']),
  C('gauge', 'indicator', t('ops.gauge'), 'Outputs', ['dial', 'meter']),
  C('slider', 'indicator', t('defaults.progressBar'), 'Outputs', ['progress', 'bar', 'fill'], 'fill'),
  C('slider', 'indicator', t('defaults.tank'), 'Outputs', ['level', 'fill', 'vertical'], 'tank'),
  C('led', 'indicator', 'LED', 'Outputs', ['light', 'boolean']),
  C('errorBox', 'indicator', t('ops.error'), 'Outputs', ['status']),
  C('chart', 'indicator', t('ops.chart'), 'Charts', ['strip', 'history', 'trend']),
  C('graph', 'indicator', t('ops.graph'), 'Charts', ['waveform', 'plot']),
  C('xyGraph', 'indicator', t('ops.xyGraph'), 'Charts', ['scatter', 'plot']),
  C('intensityGraph', 'indicator', t('ops.intensityGraph'), 'Charts', ['heatmap', 'colormap', 'spectrogram', '2d']),
  C('intensityChart', 'indicator', t('ops.intensityChart'), 'Charts', ['heatmap', 'waterfall', 'spectrogram', 'history']),
  C('digitalGraph', 'indicator', t('ops.digitalGraph'), 'Charts', ['digital', 'logic', 'bits', 'timing']),
  C('image', 'indicator', t('ops.image'), 'Charts', ['picture', 'camera', 'photo', 'frame']),
  C('array', 'control', t('catalog.arrayControl'), 'Lists and Tables', ['list']),
  C('array', 'indicator', t('catalog.arrayIndicator'), 'Lists and Tables', ['list']),
  C('table', 'control', t('ops.table'), 'Lists and Tables', ['grid', 'matrix']),
  C('record', 'control', t('catalog.recordControl'), 'Lists and Tables', ['cluster', 'struct']),
  C('record', 'indicator', t('catalog.recordIndicator'), 'Lists and Tables', ['cluster', 'struct']),
  C('listbox', 'control', t('ops.listbox'), 'Lists and Tables', ['list', 'select']),
  C('listbox', 'control', t('catalog.multiSelectListbox'), 'Lists and Tables', ['list', 'select', 'multiple'], 'multi'),
  C('multicolumnListbox', 'control', t('ops.multicolumnListbox'), 'Lists and Tables', ['list', 'columns', 'grid']),
  C('multicolumnListbox', 'indicator', t('catalog.multicolumnListboxIndicator'), 'Lists and Tables', ['list', 'columns', 'grid']),
  C('tree', 'control', t('ops.tree'), 'Lists and Tables', ['hierarchy', 'outline']),
  C('text', 'control', t('catalog.textControl'), 'Text', ['string', 'input']),
  C('text', 'indicator', t('catalog.textIndicator'), 'Text', ['string', 'display']),
  C('textArea', 'control', t('catalog.textAreaControl'), 'Text', ['multiline', 'string']),
  C('textArea', 'indicator', t('catalog.textAreaIndicator'), 'Text', ['multiline', 'log']),
  C('tab', 'control', t('catalog.tabControl'), 'Containers', ['tabs', 'pages']),
  C('label', 'indicator', t('common.label'), 'Decorations', ['caption', 'title']),
  C('label', 'indicator', t('defaults.frame'), 'Decorations', ['groupbox', 'border', 'section'], 'frame'),
  C('label', 'indicator', t('defaults.rectangle'), 'Decorations', ['box', 'shape'], 'rect'),
  C('label', 'indicator', t('defaults.roundedRectangle'), 'Decorations', ['box', 'shape'], 'roundRect'),
  C('label', 'indicator', t('defaults.ellipse'), 'Decorations', ['circle', 'shape'], 'ellipse'),
  C('label', 'indicator', t('defaults.line'), 'Decorations', ['separator', 'rule'], 'line'),
];

export const controlEntryId = (e: Pick<ControlEntry, 'kind' | 'role' | 'path' | 'variant'>): string =>
  e.kind === 'composite' ? `composite:${e.role}:${e.path ?? ''}` : `control:${e.kind}:${e.role}${e.variant ? `:${e.variant}` : ''}`;

/** The Control Palette's "Project" group: one control and one indicator entry per .lfcontrol in the project. */
export function projectControlEntries(controls: { path: string; name: string }[]): ControlEntry[] {
  return controls.flatMap((c) => [
    { kind: 'composite' as const, role: 'control' as const, title: c.name, group: 'Project' as const, aliases: ['composite', 'custom'], path: c.path },
    { kind: 'composite' as const, role: 'indicator' as const, title: t('catalog.indicator', { name: c.name }), group: 'Project' as const, aliases: ['composite', 'custom'], path: c.path },
  ]);
}

export function parseCompositeEntryId(id: string): { path: string; role: 'control' | 'indicator' } | null {
  const m = /^composite:(control|indicator):(.+)$/.exec(id);
  return m ? { role: m[1] as 'control' | 'indicator', path: m[2] } : null;
}

export function parseControlEntryId(id: string): { kind: ControlKind; role: 'control' | 'indicator'; variant?: string } | null {
  const m = /^control:([A-Za-z]+):(control|indicator)(?::([A-Za-z]+))?$/.exec(id);
  return m ? { kind: m[1] as ControlKind, role: m[2] as 'control' | 'indicator', ...(m[3] ? { variant: m[3] } : {}) } : null;
}

export function controlCatalogEntries(): CatalogEntry[] {
  return CONTROL_ENTRIES.map((e) => ({ id: controlEntryId(e), title: e.title, aliases: e.aliases, category: e.group, kind: 'control' }));
}

/** Kinds that exist only as import placeholders ; never offered for placing. */
export const UNPLACEABLE_KINDS: readonly string[] = ['interop.unmapped'];

export function nodeCatalogEntries(defs: (Pick<NodeDef, 'kind' | 'title' | 'aliases'> & { category: string })[]): CatalogEntry[] {
  return defs.filter((d) => !UNPLACEABLE_KINDS.includes(d.kind)).map((d) => ({ id: d.kind, title: d.title, aliases: d.aliases, category: d.category, kind: 'node' }));
}

/** Subprograms in the project. `path` is relative to the calling program's folder. */
export function subCatalogEntries(subs: { path: string; name: string }[]): CatalogEntry[] {
  return subs.map((s) => ({ id: `sub:${s.path}`, title: s.name, aliases: ['subprogram'], category: 'Subprograms', kind: 'sub' }));
}

// ---- Structures and constants (the diagram places these itself; they are not registry nodes) ----

/** Search words for each structure, in the words LabVIEW users and newcomers type. */
const STRUCTURE_ALIASES: Record<StructureKind | ExtraStructureKind, string[]> = {
  'loop.while': ['while', 'while loop', 'loop', 'repeat', 'until', 'do while', 'run until stop', 'structure'],
  'loop.for': ['for', 'for loop', 'loop', 'repeat', 'count', 'iterate', 'for each', 'structure'],
  case: ['case', 'case structure', 'if', 'else', 'switch', 'select', 'condition', 'structure'],
  sequence: ['sequence', 'flat sequence', 'stacked sequence', 'order', 'steps', 'frame', 'structure'],
  event: ['event', 'event structure', 'click', 'value change', 'user interface', 'structure'],
  'loop.timed': ['timed', 'timed loop', 'loop', 'period', 'rate', 'schedule', 'structure'],
  'disable.always': ['disable', 'diagram disable', 'comment out', 'skip', 'structure'],
  'disable.cond': ['conditional disable', 'conditional', 'target', 'platform', 'structure'],
  inplace: ['in place', 'in place element', 'element', 'structure'],
};

/** The order structures are listed in: loops first. */
export const DIAGRAM_STRUCTURES: (StructureKind | ExtraStructureKind)[] = ['loop.while', 'loop.for', 'case', 'sequence', 'event', 'loop.timed',
  'disable.always', 'disable.cond', 'inplace'];

export function structureTitle(k: StructureKind | ExtraStructureKind): string {
  return k in STRUCTURE_TITLES ? STRUCTURE_TITLES[k as StructureKind] : EXTRA_STRUCTURE_TITLES[k as ExtraStructureKind];
}

/** Constants offered by search and the Node palette: id suffix, title, type and search words. */
export const CONST_ENTRIES: { id: string; title: string; type: DataType; aliases: string[] }[] = [
  { id: 'f64', title: t('paletteOrder.numberConstant'), type: { k: 'f64' }, aliases: ['constant', 'numeric constant', 'number', 'numeric', 'double', 'value'] },
  { id: 'i32', title: t('paletteOrder.integerConstant'), type: { k: 'i32' }, aliases: ['constant', 'integer', 'int', 'whole number'] },
  { id: 'bool', title: t('paletteOrder.trueFalseConstant'), type: { k: 'bool' }, aliases: ['constant', 'boolean constant', 'boolean', 'bool', 'true', 'false'] },
  { id: 'string', title: t('paletteOrder.textConstant'), type: { k: 'string' }, aliases: ['constant', 'string constant', 'string', 'text'] },
  { id: 'array', title: t('paletteOrder.listConstant'), type: { k: 'array', of: { k: 'f64' } }, aliases: ['constant', 'array constant', 'array', 'list'] },
  { id: 'path', title: t('paletteOrder.pathConstant'), type: { k: 'path' }, aliases: ['constant', 'path constant', 'path', 'file', 'folder'] },
  { id: 'enum', title: t('catalog.enumConstant'), type: { k: 'enum', items: [t('defaults.item1'), t('defaults.item2')] }, aliases: ['constant', 'enum constant', 'enum', 'ring', 'menu', 'choice'] },
  { id: 'error', title: t('paletteOrder.errorConstant'), type: { k: 'error' }, aliases: ['constant', 'error constant', 'error', 'no error'] },
];

export const STRUCTURE_ENTRY_PREFIX = 'structure:';
export const CONST_ENTRY_PREFIX = 'const:';

/** Structures and constants as search entries ('structure:<kind>', 'const:<type id>'). */
export function diagramCatalogEntries(): CatalogEntry[] {
  return [
    ...DIAGRAM_STRUCTURES.map((k) => ({ id: `${STRUCTURE_ENTRY_PREFIX}${k}`, title: structureTitle(k), aliases: STRUCTURE_ALIASES[k], category: 'Structures', kind: 'node' as const })),
    ...CONST_ENTRIES.map((c) => ({ id: `${CONST_ENTRY_PREFIX}${c.id}`, title: c.title, aliases: c.aliases, category: 'Constants', kind: 'node' as const })),
  ];
}

/** The structure kind of a 'structure:<kind>' entry id, or null. */
export function parseStructureEntryId(id: string): StructureKind | ExtraStructureKind | null {
  if (!id.startsWith(STRUCTURE_ENTRY_PREFIX)) return null;
  const k = id.slice(STRUCTURE_ENTRY_PREFIX.length) as StructureKind | ExtraStructureKind;
  return DIAGRAM_STRUCTURES.includes(k) ? k : null;
}

/** The constant type of a 'const:<type id>' entry id, or null. */
export function parseConstEntryId(id: string): DataType | null {
  if (!id.startsWith(CONST_ENTRY_PREFIX)) return null;
  const c = CONST_ENTRIES.find((e) => `${CONST_ENTRY_PREFIX}${e.id}` === id);
  return c ? structuredClone(c.type) : null;
}

export function isDiagramBuiltinEntry(id: string): boolean {
  return id.startsWith(STRUCTURE_ENTRY_PREFIX) || id.startsWith(CONST_ENTRY_PREFIX);
}

/** Node palette group order: structures and constants first (what a new diagram needs first), then the registry's
 * categories, then subprograms. */
export function nodePaletteOrder(categories: string[]): string[] {
  return ['Structures', 'Constants', ...categories.filter((c) => c !== 'Structures'), 'Subprograms'];
}

// Panel references: read or write a panel item from anywhere in the diagram, get and set its properties,
// run panel actions, read and set the program's own properties, and shared values across programs (.lfglobals).
// The compiler fills in the panel item's type and kind (inferConfig with the compile env), so ports are typed.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import { liveValue } from '../../shared/model/globals';
import { chartPropProblem, chartPropType, isAppendingChart, isChartPropName } from '../../shared/charts';
import type { PanelItem } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { resolvePath } from '../exec';
import { HEADERS_KINDS, ITEMS_KINDS, PANEL_ACTIONS, PROG_PROP_NAMES, PROP_NAMES, TABLE_ITEMS_KINDS, TONES } from '../panel/runtime';
import { runSignalOf, type CompileEnv, type NodeContext, type NodeDef, type NodeRegistry, type PanelAccess, type PortDef, type PortType } from '../registry';
import type { PropName } from '../contracts';
import { ERR_IN, ERR_OUT } from './errflow';

const ANY: PortType = { any: true };
const BOOL: DataType = { k: 'bool' };
const STR: DataType = { k: 'string' };
const F64: DataType = { k: 'f64' };
const I32: DataType = { k: 'i32' };
export const TONE_TYPE: DataType = { k: 'enum', items: [...TONES] };

const NUMERIC_KINDS = ['numeric', 'slider', 'gauge'];

/** The type of one property's port. `itemKind` picks the shape of `items` (rows of cells for a multicolumn listbox). */
export function propType(name: PropName, itemType: DataType | undefined, itemKind?: string): PortType {
  if (isChartPropName(name)) return chartPropType(name);
  switch (name) {
    case 'value':
      return itemType ?? ANY;
    case 'visible':
    case 'disabled':
      return BOOL;
    case 'label':
    case 'tooltip':
    case 'format':
      return STR;
    case 'tone':
      return TONE_TYPE;
    case 'min':
    case 'max':
      return F64;
    case 'items':
      return itemKind && TABLE_ITEMS_KINDS.includes(itemKind) ? { k: 'array', of: { k: 'array', of: STR } } : { k: 'array', of: STR };
    case 'headers':
      return { k: 'array', of: STR };
    case 'history':
      return I32;
  }
}

/** Why a property does not apply to an item kind, or null. */
export function propProblem(name: PropName, item: Pick<PanelItem, 'kind' | 'label'>): string | null {
  const no = `${item.label} (a ${item.kind}) has no ${name} property.`;
  if (name === 'value' && item.kind === 'label') return no;
  if ((name === 'min' || name === 'max' || name === 'format') && !NUMERIC_KINDS.includes(item.kind)) return no;
  if (name === 'items' && !ITEMS_KINDS.includes(item.kind)) return no;
  if (name === 'headers' && !HEADERS_KINDS.includes(item.kind)) return no;
  if (name === 'history' && !isAppendingChart(item.kind)) return no;
  if (isChartPropName(name)) {
    const why = chartPropProblem(name, item.kind);
    if (why) return `${item.label} (a ${item.kind}) has no ${name} property: ${why}.`;
  }
  return null;
}

// ---- Config with the panel item filled in by the compiler -----------------------------------------------------

const itemFields = {
  item: z.string().min(1),
  itemType: dataTypeSchema.optional(),
  itemKind: z.string().optional(),
  itemLabel: z.string().optional(),
};

/** Adds the panel item's type, kind and label to the config, or says why it cannot. */
function withItem(config: Record<string, unknown>, env: CompileEnv | undefined, check?: (item: PanelItem) => string | null):
  { config: Record<string, unknown> } | { error: string } {
  const id = String(config['item'] ?? '');
  if (!id) return { error: 'pick a panel item.' };
  if (!env) return { config };
  const item = env.items.get(id);
  if (!item) return { error: `there is no panel item "${id}" on ${env.doc.name}.` };
  const problem = check?.(item);
  if (problem) return { error: problem };
  return { config: { ...config, itemType: item.type, itemKind: item.kind, itemLabel: item.label } };
}

function panelOf(ctx: NodeContext): PanelAccess {
  if (!ctx.panel) throw new Error('Panel references need a running program.');
  return ctx.panel;
}

const readCfg = z.object(itemFields);
type ReadCfg = z.infer<typeof readCfg>;

const panelRead: NodeDef<ReadCfg> = {
  kind: 'panel.read', title: 'Read Panel Item', category: 'Program', aliases: ['local', 'panel value', 'read control'], glyph: 'R',
  inputs: [],
  outputs: (c) => [{ id: 'value', label: c.itemLabel ?? 'value', type: c.itemType ?? ANY }],
  config: readCfg, effects: 'ui',
  doc: 'Reads the current value of a control or indicator on this program\'s panel, from anywhere in the diagram. A control gives what the user set; an indicator gives what was last written to it.',
  inferConfig: (config, _t, env) => withItem(config, env, (item) => (item.kind === 'label' ? `${item.label} is a label and has no value.` : null)),
  evaluate: (_i, ctx, c) => ({ value: panelOf(ctx).read(c.item) }),
};

const panelWrite: NodeDef<ReadCfg> = {
  kind: 'panel.write', title: 'Write Panel Item', category: 'Program', aliases: ['local', 'set control', 'write control'], glyph: 'W',
  inputs: (c) => [{ id: 'value', label: c.itemLabel ?? 'value', type: c.itemType ?? ANY }],
  outputs: [],
  config: readCfg, effects: 'ui',
  doc: 'Writes a value to a control or indicator on this program\'s panel, from anywhere in the diagram. Writing a control changes what the panel shows and what its terminal reads next.',
  inferConfig: (config, _t, env) => withItem(config, env, (item) => (item.kind === 'label' ? `${item.label} is a label and has no value.` : null)),
  evaluate: (i, ctx, c) => {
    panelOf(ctx).write(c.item, i['value']);
    return {};
  },
};

const propEntry = z.object({ name: z.enum(PROP_NAMES), dir: z.enum(['get', 'set']) });
const propCfg = z.object({ ...itemFields, props: z.array(propEntry).min(1) }).superRefine((c, ctx) => {
  const seen = new Set<string>();
  c.props.forEach((p, i) => {
    const k = `${p.dir}:${p.name}`;
    if (seen.has(k)) ctx.addIssue({ code: 'custom', path: ['props', i], message: `${p.name} is listed twice to ${p.dir}.` });
    seen.add(k);
  });
});
type PropCfg = z.infer<typeof propCfg>;

const panelProp: NodeDef<PropCfg> = {
  kind: 'panel.prop', title: 'Panel Item Properties', category: 'Program', aliases: ['property node', 'visible', 'disabled', 'tone', 'axis', 'scale', 'cursor', 'autoscale'], glyph: 'P',
  inputs: (c) => [ERR_IN, ...(c.props ?? []).filter((p) => p.dir === 'set').map((p): PortDef => ({ id: p.name, label: p.name, type: propType(p.name, c.itemType, c.itemKind) }))],
  outputs: (c) => [...(c.props ?? []).filter((p) => p.dir === 'get').map((p): PortDef => ({ id: p.name, label: p.name, type: propType(p.name, c.itemType, c.itemKind) })), ERR_OUT],
  config: propCfg, effects: 'ui',
  doc: 'Gets and sets properties of one panel item, in list order: value, visible, disabled, label, tooltip, tone (default, ok, warn, bad or accent), min, max, format, items (the choices of an enum or ring, the pages of a tab control, the rows of a listbox, the rows of cells of a multicolumn listbox, or the item paths of a tree), headers (multicolumn listbox column titles) and history (chart length). Each listed property is one port.',
  inferConfig: (config, _t, env) => withItem(config, env, (item) => {
    const props = Array.isArray(config['props']) ? (config['props'] as { name: PropName }[]) : [];
    for (const p of props) {
      const problem = propProblem(p.name, item);
      if (problem) return problem;
    }
    return null;
  }),
  evaluate: (i, ctx, c) => {
    const panel = panelOf(ctx);
    const out: Record<string, unknown> = {};
    for (const p of c.props) {
      if (p.dir === 'set') panel.setProp(c.item, p.name, i[p.name]);
      else out[p.name] = panel.getProp(c.item, p.name);
    }
    return out;
  },
};

const actionCfg = z.object({ ...itemFields, action: z.enum(PANEL_ACTIONS) });
type ActionCfg = z.infer<typeof actionCfg>;

const panelAction: NodeDef<ActionCfg> = {
  kind: 'panel.action', title: 'Panel Item Action', category: 'Program', aliases: ['invoke node', 'reset to default', 'clear chart', 'save image'], glyph: 'A',
  inputs: (c) => [ERR_IN, ...(c.action === 'exportImage' ? [{ id: 'path', label: 'PNG path', type: { k: 'path' } } as PortDef] : [])],
  outputs: [ERR_OUT],
  config: actionCfg, effects: 'ui',
  doc: 'Runs an action on one panel item: Reset to Default (its saved value), Focus, Clear Chart (chart history), or Save Image (a PNG of the item, to the wired path).',
  inferConfig: (config, _t, env) => withItem(config, env, (item) => {
    if (config['action'] === 'clearChart' && !isAppendingChart(item.kind)) return `${item.label} is not a chart, so it has no history to clear.`;
    if (config['action'] === 'resetToDefault' && item.kind === 'label') return `${item.label} is a label and has no value.`;
    return null;
  }),
  evaluate: async (i, ctx, c) => {
    if (c.action === 'exportImage' && !String(i['path'] ?? '')) throw new Error('Save Image needs a file path.');
    const path = c.action === 'exportImage' ? resolvePath(ctx.programDir, String(i['path'])) : undefined;
    await panelOf(ctx).action(c.item, c.action, path ? { path } : {});
    return {};
  },
};

const progPropEntry = z.object({ name: z.enum(PROG_PROP_NAMES), dir: z.enum(['get', 'set']) });
const progCfg = z.object({ props: z.array(progPropEntry).min(1) }).superRefine((c, ctx) => {
  c.props.forEach((p, i) => {
    if (p.name === 'state' && p.dir === 'set') ctx.addIssue({ code: 'custom', path: ['props', i], message: 'state is read only.' });
  });
});
type ProgCfg = z.infer<typeof progCfg>;
const progType = (name: string): DataType => (name === 'panelWidth' || name === 'panelHeight' ? I32 : STR);

const progProp: NodeDef<ProgCfg> = {
  kind: 'prog.prop', title: 'Program Properties', category: 'Program', aliases: ['window title', 'panel size', 'program properties'], glyph: 'PP',
  inputs: (c) => (c.props ?? []).filter((p) => p.dir === 'set').map((p): PortDef => ({ id: p.name, label: p.name, type: progType(p.name) })),
  outputs: (c) => (c.props ?? []).filter((p) => p.dir === 'get').map((p): PortDef => ({ id: p.name, label: p.name, type: progType(p.name) })),
  config: progCfg, effects: 'ui',
  doc: 'Gets and sets properties of this program: title (the window title), panelWidth and panelHeight (pixels), and state (read only, "running" while it runs).',
  evaluate: (i, ctx, c) => {
    const panel = panelOf(ctx);
    const out: Record<string, unknown> = {};
    for (const p of c.props) {
      if (p.dir === 'set') panel.setProgProp(p.name, i[p.name]);
      else out[p.name] = panel.getProgProp(p.name);
    }
    return out;
  },
};

// ---- Shared values -------------------------------------------------------------------------------------------

const globalCfg = z.object({
  file: z.string().min(1),
  name: z.string().min(1),
  // Filled by the compiler from the file:
  abs: z.string().optional(),
  type: dataTypeSchema.optional(),
  initial: z.unknown().optional(),
});
type GlobalCfg = z.infer<typeof globalCfg>;

function inferGlobal(config: Record<string, unknown>, env: CompileEnv | undefined): { config: Record<string, unknown> } | { error: string } {
  const file = String(config['file'] ?? '');
  const name = String(config['name'] ?? '');
  if (!file || !name) return { error: 'pick a shared values file and a value name.' };
  if (!env) return { config };
  const abs = resolvePath(env.dir, file);
  const doc = env.globals(abs);
  if (!doc) return { error: `the shared values file ${abs} could not be read. Add it to the project.` };
  const g = doc.values.find((v) => v.name === name);
  if (!g) return { error: `${file} has no value named "${name}".` };
  return { config: { ...config, abs, type: g.type, initial: g.value } };
}

/** Live shared values, one table per run (keyed by the run's abort signal, so it goes away with the run). */
const runValues = new WeakMap<AbortSignal, Map<string, unknown>>();

function table(ctx: NodeContext): Map<string, unknown> {
  const key = runSignalOf(ctx);   // the run's table, also inside an async job
  let t = runValues.get(key);
  if (!t) runValues.set(key, (t = new Map()));
  return t;
}

function keyOf(c: GlobalCfg): string {
  return `${c.abs ?? c.file}\u0000${c.name}`;
}

const globalRead: NodeDef<GlobalCfg> = {
  kind: 'global.read', title: 'Read Shared Value', category: 'Program', aliases: ['global variable', 'global read'], glyph: 'G',
  inputs: [],
  outputs: (c) => [{ id: 'value', label: c.name ?? 'value', type: c.type ?? ANY }],
  config: globalCfg, effects: 'io',
  doc: 'Reads a named value from a shared values file (.lfglobals). Every program and subprogram in the run sees the same value; it starts at the value saved in the file.',
  inferConfig: (config, _t, env) => inferGlobal(config, env),
  evaluate: (_i, ctx, c) => {
    const t = table(ctx);
    const k = keyOf(c);
    if (!t.has(k)) t.set(k, c.type ? liveValue({ name: c.name, type: c.type, value: c.initial }) : c.initial);
    return { value: t.get(k) };
  },
};

const globalWrite: NodeDef<GlobalCfg> = {
  kind: 'global.write', title: 'Write Shared Value', category: 'Program', aliases: ['global variable', 'global write'], glyph: 'G',
  inputs: (c) => [{ id: 'value', label: c.name ?? 'value', type: c.type ?? ANY }],
  outputs: [],
  config: globalCfg, effects: 'io',
  doc: 'Writes a named value in a shared values file (.lfglobals) for the rest of the run. The file on disk is not changed.',
  inferConfig: (config, _t, env) => inferGlobal(config, env),
  evaluate: (i, ctx, c) => {
    table(ctx).set(keyOf(c), i['value']);
    return {};
  },
};

export const PANELREF_NODES: NodeDef<any>[] = [panelRead, panelWrite, panelProp, panelAction, progProp, globalRead, globalWrite];

export function registerPanelRef(reg: NodeRegistry): void {
  for (const d of PANELREF_NODES) reg.register(d);
}

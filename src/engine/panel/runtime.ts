// Panel references at run time: the PanelAccess each node context gets, one per call.
// The root call reads and writes through RunIO (so the window sees it); a subprogram call uses its private panel.
// Property changes are emitted as `panelProp` events; `value` goes through the indicator path so it stays throttled.
import { CHART_PROP_NAMES, chartPropGet, chartPropNormalise, chartPropOut, isChartPropName, isUiProp } from '../../shared/charts';
import type { PanelItem } from '../../shared/model/types';
import type { PanelAction, ProgPropName, PropName, RunIO, Tone } from '../contracts';
import type { Call } from '../exec';
import type { PanelAccess } from '../registry';

export const PROP_NAMES = ['value', 'visible', 'disabled', 'label', 'tooltip', 'tone', 'min', 'max', 'format', 'items', 'history', 'headers',
  ...CHART_PROP_NAMES] as const satisfies readonly PropName[];
/** Kinds with an `items` property: the choices, pages, rows or tree paths they show. */
export const ITEMS_KINDS: readonly string[] = ['enum', 'ring', 'tab', 'listbox', 'multicolumnListbox', 'tree'];
/** Kinds whose `items` are rows of cells (string[][]) rather than a list of text. */
export const TABLE_ITEMS_KINDS: readonly string[] = ['multicolumnListbox'];
/** Kinds with a `headers` property (column titles). */
export const HEADERS_KINDS: readonly string[] = ['multicolumnListbox'];

const textList = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x ?? '')) : []);
const textRows = (v: unknown): string[][] => (Array.isArray(v) ? v.map((r) => (Array.isArray(r) ? textList(r) : [String(r ?? '')])) : []);
export const TONES = ['default', 'ok', 'warn', 'bad', 'accent'] as const satisfies readonly Tone[];
export const PROG_PROP_NAMES = ['title', 'panelWidth', 'panelHeight', 'state'] as const satisfies readonly ProgPropName[];
export const PANEL_ACTIONS = ['resetToDefault', 'focus', 'clearChart', 'exportImage'] as const satisfies readonly PanelAction[];
/** The itemId of `panelProp` events about the program itself (prog.prop). */
export const PROGRAM_ITEM = 'panel';

/** The starting value of a property, from the saved panel item. */
export function initialProp(item: PanelItem, prop: Exclude<PropName, 'value'>): unknown {
  const p = item.props;
  if (isChartPropName(prop)) return chartPropGet(p, prop);
  switch (prop) {
    case 'visible':
      return p['visible'] !== false;
    case 'disabled':
      return p['disabled'] === true;
    case 'label':
      return item.label;
    case 'tooltip':
      return typeof p['tooltip'] === 'string' ? p['tooltip'] : '';
    case 'tone':
      return Math.max(0, TONES.indexOf((p['tone'] as Tone) ?? 'default'));
    case 'min':
      return typeof p['min'] === 'number' ? p['min'] : -Infinity;
    case 'max':
      return typeof p['max'] === 'number' ? p['max'] : Infinity;
    case 'format':
      return typeof p['format'] === 'string' ? p['format'] : '';
    case 'items':
      if (item.type.k === 'enum') return [...item.type.items];
      return TABLE_ITEMS_KINDS.includes(item.kind) ? textRows(p['items']) : textList(p['items']);
    case 'history':
      return typeof p['history'] === 'number' ? p['history'] : 1024;
    case 'headers':
      return textList(p['headers']);
  }
}

/** A tone given as an enum index or a name, as its name. Throws on anything else. */
export function toneName(v: unknown): Tone {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < TONES.length) return TONES[v];
  if (typeof v === 'string' && (TONES as readonly string[]).includes(v)) return v as Tone;
  throw new Error(`A tone is one of ${TONES.join(', ')}. ${JSON.stringify(v)} is not.`);
}

function normalise(item: PanelItem, prop: Exclude<PropName, 'value'>, v: unknown): unknown {
  if (isChartPropName(prop)) return chartPropNormalise(prop, v, item.label);
  switch (prop) {
    case 'visible':
    case 'disabled':
      return v === true;
    case 'label':
    case 'tooltip':
    case 'format':
      return String(v ?? '');
    case 'tone':
      return toneName(v);
    case 'min':
    case 'max':
      return Number(v);
    case 'items':
      if (!Array.isArray(v)) throw new Error(`${item.label}: items needs a list of text.`);
      if (TABLE_ITEMS_KINDS.includes(item.kind)) return textRows(v);
      return v.map(String);
    case 'headers':
      if (!Array.isArray(v)) throw new Error(`${item.label}: headers needs a list of text.`);
      return v.map(String);
    case 'history': {
      const n = Math.trunc(Number(v));
      if (!(n >= 1)) throw new Error(`${item.label}: the chart history must be at least 1 point.`);
      return n;
    }
  }
}

export interface PanelRuntime { access(call: Call): PanelAccess }

export function createPanelRuntime(io: RunIO): PanelRuntime {
  const props = new Map<string, Map<string, unknown>>();       // program \0 callPath \0 item -> prop -> value
  const controls = new Map<string, unknown>();                  // root control writes when RunIO cannot take them
  const indicators = new Map<string, unknown>();                // last indicator writes made here
  const progProps = new Map<string, Map<string, unknown>>();
  const cache = new WeakMap<Call, PanelAccess>();

  const make = (call: Call): PanelAccess => {
    const program = call.prog.path;
    const callPath = call.callPath;
    const key = (itemId: string) => `${program}\u0000${callPath}\u0000${itemId}`;
    const itemOf = (itemId: string): PanelItem => {
      const item = call.prog.items.get(itemId);
      if (!item) throw new Error(`There is no panel item "${itemId}" on ${call.prog.doc.name}.`);
      return item;
    };
    const emitProp = (itemId: string, prop: PropName | ProgPropName, value: unknown) =>
      io.emit({ t: 'panelProp', program, callPath, itemId, prop, value });

    const read = (itemId: string): unknown => {
      const item = itemOf(itemId);
      if (call.panel) return call.panel.has(itemId) ? call.panel.get(itemId) : item.value;
      if (item.role === 'control') {
        if (controls.has(key(itemId))) return controls.get(key(itemId));
        const v = io.readControl(program, callPath, itemId);
        return v === undefined ? item.value : v;
      }
      const v = io.readIndicator?.(program, callPath, itemId);
      if (v !== undefined) return v;
      return indicators.has(key(itemId)) ? indicators.get(key(itemId)) : item.value;
    };

    const write = (itemId: string, value: unknown): void => {
      const item = itemOf(itemId);
      if (call.panel) {
        call.panel.set(itemId, value);
      } else if (item.role === 'control') {
        if (io.writeControl) io.writeControl(program, callPath, itemId, value);
        else controls.set(key(itemId), value);
      }
      if (item.role === 'indicator') {
        indicators.set(key(itemId), value);
        io.writeIndicator(program, callPath, itemId, value);
      }
      io.emit({ t: 'indicator', program, callPath, itemId, value });
    };

    const progState = () => {
      const k = `${program}\u0000${callPath}`;
      let m = progProps.get(k);
      if (!m) progProps.set(k, (m = new Map()));
      return m;
    };

    return {
      program,
      callPath,
      read,
      write,
      getProp(itemId, prop) {
        if (prop === 'value') return read(itemId);
        const item = itemOf(itemId);
        // Cursors the user dragged in the window are newer than anything set here.
        if (isUiProp(prop) && !call.panel) {
          const ui = io.readUiProp?.(program, callPath, itemId, prop);
          if (ui !== undefined) return ui;
        }
        const m = props.get(key(itemId));
        if (m?.has(prop)) {
          const v = m.get(prop);
          return prop === 'tone' ? TONES.indexOf(v as Tone) : isChartPropName(prop) ? chartPropOut(prop, v) : v;
        }
        return initialProp(item, prop);
      },
      setProp(itemId, prop, value) {
        if (prop === 'value') {
          write(itemId, value);
          return;
        }
        const item = itemOf(itemId);
        const v = normalise(item, prop, value);
        let m = props.get(key(itemId));
        if (!m) props.set(key(itemId), (m = new Map()));
        m.set(prop, v);
        emitProp(itemId, prop, v);
        // A scale's min or max set from the diagram turns that axis's autoscale off.
        const axis = /^([xyz])(?:Min|Max)$/.exec(prop);
        if (axis) {
          const auto = `${axis[1]}Auto` as PropName;
          m.set(auto, false);
          emitProp(itemId, auto, false);
        }
      },
      async action(itemId, action, args = {}) {
        const item = itemOf(itemId);
        if (action === 'resetToDefault') {
          write(itemId, structuredClone(item.value));
          return;
        }
        if (action === 'exportImage') {
          if (!args.path) throw new Error('Save Image needs a file path.');
          if (!io.ui.panelAction) throw new Error('Saving a panel image is not available in this engine.');
        }
        await io.ui.panelAction?.({ program, callPath, itemId, action, ...(args.path ? { path: args.path } : {}) });
      },
      getProgProp(name) {
        const m = progState();
        if (m.has(name)) return m.get(name);
        const doc = call.prog.doc;
        switch (name) {
          case 'title':
            return doc.name;
          case 'panelWidth':
            return doc.panel.width;
          case 'panelHeight':
            return doc.panel.height;
          case 'state':
            return 'running';
        }
      },
      setProgProp(name, value) {
        if (name === 'state') throw new Error('The program state is read only.');
        const v = name === 'title' ? String(value ?? '') : Math.max(1, Math.round(Number(value)));
        progState().set(name, v);
        emitProp(PROGRAM_ITEM, name, v);
      },
    };
  };

  return {
    access(call) {
      let a = cache.get(call);
      if (!a) cache.set(call, (a = make(call)));
      return a;
    },
  };
}

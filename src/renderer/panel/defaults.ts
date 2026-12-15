import { defaultValue, type DataType } from '../../shared/types/datatype';
import type { ControlKind, PanelItem } from '../../shared/model/types';
import { t } from '../../shared/i18n';

export const GRID = 8;

export const CONTROL_KINDS: ControlKind[] = ['numeric', 'slider', 'gauge', 'toggle', 'button', 'led', 'text', 'textArea',
  'enum', 'path', 'resource', 'table', 'array', 'record', 'chart', 'graph', 'xyGraph', 'errorBox', 'label',
  'tab', 'ring', 'listbox', 'multicolumnListbox', 'tree', 'intensityGraph', 'intensityChart', 'digitalGraph'];

export type PanelItemDefaults = Omit<PanelItem, 'id' | 'x' | 'y' | 'label'>;

const F64: DataType = { k: 'f64' };
const STR: DataType = { k: 'string' };
const BOOL: DataType = { k: 'bool' };
const I32: DataType = { k: 'i32' };
const F64_2D: DataType = { k: 'array', of: { k: 'array', of: { k: 'f64' } } };
const ENUM_ITEMS = [t('defaults.item1'), t('defaults.item2'), t('defaults.item3')];
const PAGES = [t('defaults.page1'), t('defaults.page2')];

interface Spec { w: number; h: number; type: DataType; value?: unknown; props?: Record<string, unknown>; showLabel?: boolean }

function spec(kind: ControlKind, role: 'control' | 'indicator'): Spec {
  switch (kind) {
    case 'numeric': return { w: 96, h: 28, type: F64, props: { format: '%.3f', unit: '' } };
    case 'slider': return { w: 200, h: 32, type: F64, props: { min: 0, max: 100 } };
    case 'gauge': return { w: 128, h: 128, type: F64, props: { min: 0, max: 100 } };
    case 'toggle': return { w: 80, h: 32, type: BOOL, props: { mechanical: 'switch' } };
    case 'button': return { w: 88, h: 32, type: BOOL, props: { mechanical: 'latch' } };
    case 'led': return { w: 32, h: 32, type: BOOL, props: { onToken: 'ok' } };
    case 'text': return { w: 160, h: 28, type: STR };
    case 'textArea': return { w: 240, h: 96, type: STR };
    case 'enum': return { w: 144, h: 28, type: { k: 'enum', items: ENUM_ITEMS }, props: { items: [...ENUM_ITEMS] } };
    case 'path': return { w: 240, h: 28, type: { k: 'path' }, props: { mode: 'open' } };
    case 'resource': return { w: 216, h: 28, type: STR };
    case 'table': return { w: 320, h: 160, type: { k: 'array', of: { k: 'array', of: STR } } };
    case 'array': return { w: 200, h: 96, type: { k: 'array', of: F64 } };
    case 'record': return { w: 200, h: 120,
      type: { k: 'record', fields: [{ name: 'value', type: F64 }, { name: 'name', type: STR }] } };
    case 'chart': return { w: 360, h: 200, type: F64, props: { history: 1024 } };
    case 'graph': return { w: 360, h: 200, type: { k: 'array', of: F64 } };
    case 'xyGraph': return { w: 360, h: 200,
      type: { k: 'record', fields: [{ name: 'x', type: { k: 'array', of: F64 } }, { name: 'y', type: { k: 'array', of: F64 } }] } };
    case 'intensityGraph': return { w: 360, h: 240, type: F64_2D };
    case 'intensityChart': return { w: 360, h: 240, type: { k: 'array', of: F64 }, props: { history: 256 } };
    case 'digitalGraph': return { w: 360, h: 200, type: { k: 'array', of: { k: 'array', of: BOOL } } };
    case 'errorBox': return { w: 240, h: 56, type: { k: 'error' } };
    case 'label': return { w: 120, h: 24, type: { k: 'void' }, showLabel: true };
    case 'composite': return { w: 200, h: 96, type: { k: 'void' }, props: { path: '' } };
    case 'image': return { w: 320, h: 240, type: { k: 'image' }, value: { w: 0, h: 0, channels: 1, data: new Uint8Array(0) }, props: { fit: 'fit' } };
    case 'tab': return { w: 360, h: 224, type: { k: 'enum', items: PAGES }, props: { items: [...PAGES] }, showLabel: false };
    case 'ring': return { w: 144, h: 28, type: I32, props: { items: [...ENUM_ITEMS], values: [0, 1, 2] } };
    case 'listbox': return { w: 160, h: 112, type: I32, props: { items: [...ENUM_ITEMS] } };
    case 'multicolumnListbox': return { w: 320, h: 136, type: I32, props: {
      items: ENUM_ITEMS.map((x, i) => [x, String(i + 1)]), headers: [t('defaults.column1'), t('defaults.column2')], showHeader: true } };
    case 'tree': return { w: 224, h: 160, type: STR, props: {
      items: [ENUM_ITEMS[0], `${ENUM_ITEMS[0]}/${ENUM_ITEMS[1]}`, ENUM_ITEMS[2]] } };
  }
  void role;
}

/**
 * Palette variants: one kind drawn another way. The variant's props go over the kind's defaults, and a variant can
 * change the size, the type and the default label.
 */
export interface ControlVariant { props: Record<string, unknown>; w?: number; h?: number; type?: DataType; value?: unknown;
  showLabel?: boolean; label?: string }

export const CONTROL_VARIANTS: Record<string, Partial<Record<ControlKind, ControlVariant>>> = {
  vertical: { slider: { w: 56, h: 200, props: { orientation: 'vertical' } } },
  fill: { slider: { w: 200, h: 28, props: { style: 'fill' }, label: t('defaults.progressBar') } },
  tank: { slider: { w: 64, h: 160, props: { style: 'fill', orientation: 'vertical' }, label: t('defaults.tank') } },
  knob: { gauge: { w: 112, h: 112, props: { style: 'knob' }, label: t('defaults.knob') } },
  menu: { ring: { props: { style: 'menu' }, label: t('defaults.menuRing') }, enum: { props: { style: 'menu' } } },
  multi: {
    listbox: { type: { k: 'array', of: I32 }, value: [], props: { multi: true } },
    tree: { type: { k: 'array', of: STR }, value: [], props: { multi: true } },
  },
  rect: { label: { w: 160, h: 96, props: { shape: 'rect', z: -1 }, showLabel: false, label: t('defaults.rectangle') } },
  roundRect: { label: { w: 160, h: 96, props: { shape: 'roundRect', z: -1 }, showLabel: false, label: t('defaults.roundedRectangle') } },
  ellipse: { label: { w: 120, h: 96, props: { shape: 'ellipse', z: -1 }, showLabel: false, label: t('defaults.ellipse') } },
  line: { label: { w: 160, h: 8, props: { shape: 'line', z: -1 }, showLabel: false, label: t('defaults.line') } },
  frame: { label: { w: 240, h: 136, props: { shape: 'frame', z: -1 }, label: t('defaults.frame') } },
};

/** The variant of this kind, or undefined. */
export function variantOf(kind: ControlKind, variant: string | undefined): ControlVariant | undefined {
  return variant ? CONTROL_VARIANTS[variant]?.[kind] : undefined;
}

/** The size, type, starting value and props of a new panel item of this kind. */
export function panelItemDefaults(kind: ControlKind, role: 'control' | 'indicator', variant?: string): PanelItemDefaults {
  if (kind === 'button' && role === 'indicator') throw new Error('A button can only be a control');
  const s = spec(kind, role);
  const v = variantOf(kind, variant);
  const type = v?.type ?? s.type;
  const value = v?.value !== undefined ? v.value : v?.type ? defaultValue(v.type) : s.value !== undefined ? s.value : defaultValue(s.type);
  return {
    w: v?.w ?? s.w, h: v?.h ?? s.h, role, showLabel: v?.showLabel ?? s.showLabel ?? kind !== 'label', type,
    value: structuredClone(value),
    props: structuredClone({ ...(s.props ?? {}), ...(v?.props ?? {}) }),
  } as PanelItemDefaults;
}

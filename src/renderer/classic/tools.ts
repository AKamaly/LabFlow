import { t } from '../i18n';
// The Classic tools. By default the tool follows the pointer (over a port you wire, over a control you
// operate it, over a label you edit text, elsewhere you select and move). The Tools palette can fix one tool.
export type ToolId = 'operate' | 'select' | 'wire' | 'text' | 'colour' | 'scroll' | 'breakpoint' | 'probe';

export const TOOLS: { id: ToolId; title: string }[] = [
  { id: 'operate', title: t('tools.operateValues') },
  { id: 'select', title: t('tools.selectAndMove') },
  { id: 'wire', title: t('common.wire') },
  { id: 'text', title: t('tools.editText') },
  { id: 'colour', title: t('tools.colour') },
  { id: 'scroll', title: t('tools.scroll') },
  { id: 'breakpoint', title: t('tools.breakpoint') },
  { id: 'probe', title: t('common.probe') },
];

/** What is under the pointer. */
export type Zone = 'port' | 'control' | 'text' | 'wire' | 'node' | 'item' | 'pane' | 'none';

/** Anything with Element.closest (tests pass a fake). */
export interface Closest { closest(selector: string): unknown }

const ZONES: [Zone, string][] = [
  ['port', '.react-flow__handle, .lf-port'],
  ['text', '.lf-item-label, .lf-label-edit, .lf-node-title, .lf-const-input, .lf-const-value, [contenteditable="true"]'],
  ['control', '.lf-item-body'],
  ['wire', '.react-flow__edge'],
  ['node', '.react-flow__node'],
  ['item', '.lf-item'],
  ['pane', '.react-flow__pane, .lf-panel-canvas, .lf-panel-scroll'],
];

export function zoneOf(el: Closest | null): Zone {
  if (!el) return 'none';
  for (const [zone, sel] of ZONES) if (el.closest(sel)) return zone;
  return 'none';
}

/** Automatic tool selection: the tool the pointer's position implies. */
export function autoTool(zone: Zone): ToolId {
  switch (zone) {
    case 'port':
      return 'wire';
    case 'control':
      return 'operate';
    case 'text':
      return 'text';
    default:
      return 'select';
  }
}

/** The tool in effect: a fixed tool when automatic selection is off, else the one under the pointer. */
export function effectiveTool(auto: boolean, fixed: ToolId, zone: Zone): ToolId {
  return auto ? autoTool(zone) : fixed;
}

/** Splits an xyflow element id (`<frame>/<id>`, frame may hold slashes) into frame and id. */
export function splitFlowId(flowId: string): { frame: string; id: string } {
  const i = flowId.lastIndexOf('/');
  return i < 0 ? { frame: '', id: flowId } : { frame: flowId.slice(0, i), id: flowId.slice(i + 1) };
}

/** The LED colour the Colour tool moves to next. */
export function nextLedToken(cur: unknown): 'ok' | 'bad' | 'accent' {
  return cur === 'ok' ? 'bad' : cur === 'bad' ? 'accent' : 'ok';
}

import type { DataType } from '../types/datatype';

// Structure and terminal conventions (the fixed contract for the compiler and the editor):
// - Terminal node: kind 'terminal', config.item = panelItemId. A control terminal has output `value`;
//   an indicator terminal has input `value`.
// - Constant: kind 'const', config { type: DataType, value }, output `value`.
// - Subprogram call: kind 'sub', config.path (relative to the calling program's folder).
//   Ports are `in:<itemId>` and `out:<itemId>`, in connector order.
// - Structures (loop.for, loop.while, case, sequence):
//   - config.tunnels: { id; dir: 'in'|'out'; mode: TunnelMode; useDefault? }[]
//     Loop out tunnels: 'last' (the last value), 'index' (a list of every value), 'conditional' (a list of the values
//     whose `@out.cond:<id>` is true) and 'concat' (the inner lists joined end to end).
//   - config.shifts: { id; type: DataType }[]. A shift register with no wire on its outer input is uninitialized:
//     it keeps its value from the last run of the loop (and from the last call of the same program instance).
//   - Outer ports: `tun:<id>` and `sr:<id>`, plus `count` (for) and `select` (case).
//   - Inside every frame there are two implicit nodes: `@in` (outputs `tun:<id>`, `sr:<id>`, `i`)
//     and `@out` (inputs `tun:<id>`, `sr:<id>`, `cond:<id>`, `stop`).
//   - loop.while takes config.stopWhen: 'true' | 'false', default 'true'.
//   - loop.for takes config.stopTerminal: boolean (default false). When true the loop has a `stop` input inside and
//     ends early after the iteration where stop meets config.stopWhen.
//   - case takes config.ignoreCase: boolean (default false): text selectors match their frames without regard to case.
//     An error selector matches frames 'Error' and 'No Error' (or 'true' and 'false').
// - Feedback Node: kind 'feedback', config { type: DataType }, input `in`, optional input `init`, output `out`.
//   It sits directly inside a loop frame and gives the value `in` had on the previous iteration.
// - Event structure (kind 'event'): config.tunnels as Case, config.dynamic: { id }[] adds outer ports `reg:<id>`
//   (a user event reference), plus outer input `timeout` (ms, -1 waits forever). Frames list `events`; one may be
//   `isTimeout`. Inside, `@in` also has `source`, `type` and `data` (the user event's value).

export interface ProgramDoc {
  format: 'labflow.program'; version: 1; id: string; name: string; description: string;
  panel: { width: number; height: number; items: PanelItem[];
    /** What the panel does when its window resizes during a run. Absent means 'none' (the layout stays as drawn). */
    resize?: PanelResize };
  diagram: Diagram;
  connector: { inputs: string[]; outputs: string[] };          // panel item ids, in port order
  icon: { text: string; glyph: 'none' | 'wave' | 'meter' | 'gear' | 'file' | 'check' | 'loop' };
  /** Type-generic: connector items with props.any take the types wired at each call site. */
  generic?: boolean;
  /**
   * How calls to this program share state (uninitialized shift registers, Feedback Nodes, stateful nodes).
   * 'nonReentrant': one instance for the whole run; calls wait for each other. 'preallocated': one instance per
   * call site. 'shared': a fresh instance for each call. Absent (files saved before this field): reentrant with
   * one instance per call site, the same as 'preallocated'. New programs are 'nonReentrant'.
   */
  reentrancy?: Reentrancy;
}
export type Reentrancy = 'nonReentrant' | 'preallocated' | 'shared';
export const REENTRANCY_MODES: readonly Reentrancy[] = ['nonReentrant', 'preallocated', 'shared'];
export type TunnelMode = 'value' | 'index' | 'last' | 'conditional' | 'concat';
export const TUNNEL_MODES: readonly TunnelMode[] = ['value', 'index', 'last', 'conditional', 'concat'];
export interface Diagram { nodes: DiagramNode[]; wires: Wire[]; notes: { id: string; x: number; y: number; text: string }[] }
export interface DiagramNode { id: string; kind: string; x: number; y: number; w?: number; h?: number; label?: string;
  config: Record<string, unknown>; frames?: Frame[] }
export interface Frame { id: string; match?: string[]; isDefault?: boolean;
  /** Event structure frames: the events this frame handles. `source` is a panel item id, 'panel', or a dynamic registration id. */
  events?: FrameEvent[];
  /** Event structure: the frame that runs when no event arrives within the timeout. */
  isTimeout?: boolean;
  diagram: Diagram;
  /** Per-frame settings of structure kinds that need them (disable.cond: { condition }). */
  config?: Record<string, unknown> }
export type FrameEventType = 'valueChange' | 'mouseDown' | 'keyDown' | 'panelClose' | 'user';
export interface FrameEvent { source: string; type: FrameEventType }
export interface Wire { id: string; from: PortRef; to: PortRef }
export interface PortRef { node: string; port: string }
export type ControlKind = 'numeric'|'slider'|'gauge'|'toggle'|'button'|'led'|'text'|'textArea'|'enum'|'path'|'resource'
  |'table'|'array'|'record'|'chart'|'graph'|'xyGraph'|'errorBox'|'label'|'image'
  |'composite'    // composite: a .lfcontrol on the Panel; props.path is its project path
  // Lists and containers. Their props (all optional, so older files load unchanged):
  // - tab: an enum whose items are the page captions (props.items); the value is the shown page.
  // - ring: an i32 picked from props.items, each item carrying props.values[i] (default i); props.style 'menu'.
  // - listbox: props.items; the value is the selected row (i32, -1 for none), or with props.multi the rows (i32[]).
  // - multicolumnListbox: props.items is rows of cell text (string[][]), props.headers the column titles,
  //   props.showHeader; the value is as for listbox.
  // - tree: props.items are item paths ('Parent/Child'), each path is that item's tag; the value is the selected tag
  //   ('' for none), or with props.multi the tags (string[]).
  |'tab'|'ring'|'listbox'|'multicolumnListbox'|'tree'
  |'intensityGraph'|'intensityChart'|'digitalGraph';   // settings in props (src/shared/charts.ts)
/** Panel resize modes: 'anchor' moves and stretches items by their anchors, 'scale' scales every item. */
export type PanelResize = 'none' | 'anchor' | 'scale';
// Layout props any panel item may carry (all optional):
// - parent, page: the tab control and page the item sits on (coordinates stay panel coordinates);
// - z: drawing order among siblings, higher in front (default 0; decorations start at -1);
// - anchorX 'left'|'right'|'center'|'stretch', anchorY 'top'|'bottom'|'center'|'stretch' (panel resize 'anchor');
// - scaleWithPane: this item grows with the window and the items right of and below it move with the edges.
// Decorations are label items with props.shape: 'text' (default), 'rect', 'roundRect', 'ellipse', 'line', 'frame'.
export interface PanelItem { id: string; kind: ControlKind; role: 'control' | 'indicator'; label: string; showLabel: boolean;
  x: number; y: number; w: number; h: number; type: DataType; value: unknown; props: Record<string, unknown> }
export interface ProjectDoc { format: 'labflow.project'; version: 1; name: string;
  programs: string[]; instruments: { alias: string; resource: string }[];
  /** Database aliases: connection strings with no password; the password is in the Keychain by alias. */
  databases?: { alias: string; connection: string }[];
  /** Packed libraries (.lfpack-lib), relative to the project folder; `version` is the lowest version accepted. */
  libraries?: { path: string; version?: string }[];
  /** Shared values files (`.lfglobals`), relative to the project folder. */
  globals?: string[];
  /** The project's string table: locale, then key, then text. A panel label or a program dialog's text
   * written as `@key` shows the entry for the app's language, falling back to `en`. */
  strings?: Record<string, Record<string, string>>;
  /** Standalone app builds. `main` and `icon` (a PNG) are relative to the project folder; `packs` are pack ids. */
  builds?: { name: string; main: string; icon?: string; title: string; packs: string[]; version: string }[] }
export type FramePath = string;   // '' = top diagram; 'n12/f0' = frame f0 of structure n12; nests with '/'

/** Ids of the two implicit nodes inside every structure frame. */
export const FRAME_IN = '@in';
export const FRAME_OUT = '@out';

export type EditOp =
  | { op: 'addNode'; frame: FramePath; node: DiagramNode }
  | { op: 'moveNodes'; frame: FramePath; moves: { id: string; x: number; y: number }[] }
  | { op: 'resizeNode'; frame: FramePath; id: string; w: number; h: number }
  | { op: 'deleteItems'; frame: FramePath; ids: string[] }               // nodes, wires, notes; cascades wires
  | { op: 'connect'; frame: FramePath; wire: Wire }                      // replaces any wire already on that input
  | { op: 'setNodeConfig'; frame: FramePath; id: string; config: Record<string, unknown> }   // shallow merge
  | { op: 'setLabel'; frame: FramePath; id: string; label: string }
  | { op: 'addFrame'; frame: FramePath; node: string; at: number; newFrame: Frame }
  | { op: 'removeFrame'; frame: FramePath; node: string; frameId: string }
  | { op: 'setFrameMatch'; frame: FramePath; node: string; frameId: string; match: string[]; isDefault: boolean }
  | { op: 'setFrameConfig'; frame: FramePath; node: string; frameId: string; config: Record<string, unknown> }   // shallow merge
  | { op: 'addPanelItem'; item: PanelItem; terminal: DiagramNode }       // terminal goes in the top diagram
  | { op: 'updatePanelItem'; id: string; patch: Partial<Omit<PanelItem, 'id'>> }
  | { op: 'deletePanelItems'; ids: string[] }                            // cascades terminals and their wires
  | { op: 'setConnector'; inputs: string[]; outputs: string[] }
  | { op: 'setMeta'; name?: string; description?: string; icon?: ProgramDoc['icon']; panelResize?: PanelResize; reentrancy?: Reentrancy }
  | { op: 'replaceDiagram'; frame: FramePath; diagram: Diagram }
  // The events an event structure frame handles (Edit Events).
  | { op: 'setFrameEvents'; frame: FramePath; node: string; frameId: string; events: FrameEvent[]; isTimeout: boolean };

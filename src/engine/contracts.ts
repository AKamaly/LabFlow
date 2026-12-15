// engine contract types, copied from the plan's Interfaces blocks.
// Types only. The implementing files (compile.ts, scheduler.ts, protocol.ts, debug.ts) re-export these.
import type { ProgramDoc, FramePath } from '../shared/model/types';
import type { TypeDefDoc } from '../shared/model/typedef';
import type { GlobalsDoc } from '../shared/model/globals';
import type { CameraReply, CameraRequest, Clock, SessionPoolLike, UiBridge } from './registry';

// ---- Compiler ----------------------------------------------------

export type CompileErrorCode = 'unknown-node' | 'unwired-required' | 'type-mismatch' | 'multiple-sources' | 'cycle'
  | 'missing-subprogram' | 'recursive-subprogram' | 'case-output-unwired' | 'case-no-default' | 'bad-config' | 'missing-terminal'
  | 'missing-typedef';
export interface CompileError { code: CompileErrorCode; program: string; frame: FramePath; nodeId?: string; wireId?: string; message: string }
/** Opaque to callers except the scheduler. The scheduler fills `programs` with its own program records. */
export interface ExecGraph { root: string; programs: Map<string, unknown> }
export type CompileResult =
  | { ok: true; graph: ExecGraph; coercions: { program: string; frame: FramePath; wireId: string }[] }
  | { ok: false; errors: CompileError[]; coercions: { program: string; frame: FramePath; wireId: string }[] };

// ---- Scheduler --------------------------------------------------

export type RunStatus = 'ok' | 'aborted' | 'error' | 'stopped';
export interface RunResult { status: RunStatus; error?: { program: string; path: string; nodeId: string; message: string }; durationMs: number }
export type RunEvent =
  | { t: 'indicator'; program: string; callPath: string; itemId: string; value: unknown }
  | { t: 'node'; program: string; path: string; nodeId: string; phase: 'start' | 'done' }
  | { t: 'wire'; program: string; path: string; wireId: string; value: unknown }
  | { t: 'paused'; program: string; path: string; nodeId: string }
  | { t: 'log'; text: string }
  // A property node changed how a panel item looks. `itemId` 'panel' is the program itself (prog.prop).
  | { t: 'panelProp'; program: string; callPath: string; itemId: string; prop: PropName | ProgPropName; value: unknown };
export interface RunIO { readControl(program: string, callPath: string, itemId: string): unknown;
  writeIndicator(program: string, callPath: string, itemId: string, value: unknown): void; emit(e: RunEvent): void;
  ui: UiBridge; sessions: SessionPoolLike;
  /** A diagram wrote a control's value (panel.write). Absent: the panel runtime keeps the value itself. */
  writeControl?(program: string, callPath: string, itemId: string, value: unknown): void;
  /** The last value written to an indicator, for panel.read. Absent: the last value panel.write wrote, else the saved value. */
  readIndicator?(program: string, callPath: string, itemId: string): unknown;
  /** A property the window changes too (a graph's cursors), latest from either side. Absent: none. */
  readUiProp?(program: string, callPath: string, itemId: string, prop: string): unknown }
export interface RunOptions { clock?: Clock; seed?: number; debug?: DebugController }
export interface RunHandle { done: Promise<RunResult>; abort(): void }

// ---- Debugging --------------------------------------------------

export interface DebugController {
  highlightMs: number; breakpoints: Set<string>; probes: Set<string>;   // ids are '<program>#<path>/<nodeId|wireId>'
  beforeNode(program: string, path: string, nodeId: string, callPath?: string): Promise<void>;    // pauses on breakpoint or step
  pause(): void; resume(): void; step(kind: 'over' | 'into' | 'out'): void;
  /** Optional: the scheduler calls it when a node has finished, so Step Over and Step Out know when to stop. */
  afterNode?(program: string, path: string, nodeId: string, callPath?: string): void;
}

// ---- Engine process protocol ------------------------------------

export type EngineRequest =
  | { t: 'run'; runId: string; root: string; docs: Record<string, ProgramDoc>; controls: Record<string, Record<string, unknown>>;
      aliases: Record<string, string>; debug?: { highlightMs: number; breakpoints: string[]; probes: string[]; startPaused?: boolean };
      /** Typedefs the programs use, keyed by absolute path (build with typedefClosure). */
      types?: Record<string, TypeDefDoc>;
      /** Shell integration 2: a fixed seed repeats the run's random numbers (RunOptions.seed). */
      seed?: number;
      /** Shell integration 2: DB aliases and bridge tokens main resolved for this run (run-env.ts). */
      secrets?: RunSecrets;
      /** Shared values files (.lfglobals) the programs use, keyed by absolute path. */
      globals?: Record<string, GlobalsDoc>;
      /** Shell integration 2: the lowest version the project accepts, per packed library file. */
      libraries?: Record<string, string> }
  | { t: 'abort'; runId: string } | { t: 'pause'; runId: string } | { t: 'resume'; runId: string }
  | { t: 'step'; runId: string; kind: 'over' | 'into' | 'out' }
  | { t: 'setControl'; runId: string; program: string; callPath: string; itemId: string; value: unknown }
  | { t: 'setDebug'; runId: string; highlightMs?: number; breakpoints?: string[]; probes?: string[] }
  | { t: 'dialogResult'; runId: string; reqId: string; value: unknown }
  | { t: 'io'; reqId: string; resource: string; command: string; read: boolean; timeoutMs: number }
  | { t: 'discover'; reqId: string }
  // Shell integration (I4, I5): the host's answers to the engine's printPdf and camera events.
  | { t: 'printPdfResult'; runId: string; reqId: string; ok: boolean; error?: string }
  | { t: 'cameraResult'; runId: string; reqId: string; reply?: CameraReply; error?: string }
  // Shell integration 2 (I17): the engine's PackHost reloads its packs; pack node ports resolve in the engine.
  | { t: 'packs'; reqId: string; dirs: string[]; disabled?: string[] }
  | { t: 'catalogPorts'; reqId: string; kind: string; config: Record<string, unknown> }
  // USB DAQ devices by vendor id, for the Instruments window's notes.
  | { t: 'daqDevices'; reqId: string }
  // A panel event that a running event structure registered for (see `started.registered`).
  | { t: 'uiEvent'; runId: string; program: string; callPath: string; itemId: string | 'panel'; type: string;
      old?: unknown; new?: unknown; key?: string }
  // The shell finished a panel action that needs the window (exportImage).
  | { t: 'panelActionResult'; runId: string; reqId: string; ok: boolean; error?: string }
  // The user moved a graph's cursors; property nodes read them (UI_PROPS in src/shared/charts.ts).
  | { t: 'uiProp'; runId: string; program: string; callPath: string; itemId: string; prop: string; value: unknown }
  // Main's watchdog (engine-host.ts checkResponsive): a stuck event loop never answers.
  | { t: 'ping'; reqId: string }
  // Tools > Run Tests runs here, not in main, and Stop aborts it.
  | { t: 'runTests'; reqId: string; project: import('../shared/model/types').ProjectDoc; docs: Record<string, ProgramDoc>;
      projectDir?: string; only?: string; timeoutMs?: number }
  | { t: 'abortTests'; reqId: string };
export type EngineEvent =
  | ({ runId: string } & RunEvent)
  // `registered`: the root panel's events some event structure handles. The renderer sends only these.
  | { t: 'started'; runId: string; registered?: UiEventRegistration[] }
  // A panel action for the window. With `reqId` (exportImage) the shell answers with `panelActionResult`.
  | { t: 'panelAction'; runId: string; reqId?: string; program: string; callPath: string; itemId: string; action: PanelAction; path?: string }
  | { t: 'dialog'; runId: string; reqId: string; kind: 'message' | 'confirm' | 'prompt' | 'file'; text: string; options: Record<string, unknown> }
  | { t: 'finished'; runId: string; result: RunResult; indicators: Record<string, Record<string, unknown>> }
  | { t: 'ioResult'; reqId: string; ok: boolean; data?: string; error?: string }
  | { t: 'discoverResult'; reqId: string; resources: DiscoveredResource[] }
  // Shell integration (I4, I5): the utility process cannot print or open a camera, so it asks. Main prints
  // (report-pdf.ts); the renderer answers camera requests (camera.ts handleCameraRequest).
  | { t: 'printPdf'; runId: string; reqId: string; html: string; path: string }
  | { t: 'camera'; runId: string; reqId: string; req: CameraRequest }
  // I17: the pack state after a reload (or the refusal while a run is going), with the catalog it gives.
  | { t: 'packsResult'; reqId: string; error?: string; packs: import('./packs/host').PackStatus[];
      nodes: import('../shared/catalog').NodeMeta[]; controls: import('../shared/catalog').ControlMeta[] }
  | { t: 'catalogPortsResult'; reqId: string; result: import('../shared/catalog').PortsResult }
  | { t: 'daqDevicesResult'; reqId: string; devices: import('../io/daq/usb-daq').UsbDaqDevice[] }
  | { t: 'pong'; reqId: string }
  | { t: 'runTestsResult'; reqId: string; report?: import('./testing/runner').TestReport; error?: string };
/** Secrets main resolved for one run (I6, I13). Never written to disk, never logged. */
export interface RunSecrets {
  /** Project DB alias to the full connection string (password included). */
  db?: Record<string, string>;
  /** LabVIEW bridge resource (LVBRIDGE::host::port) to its token. */
  bridgeTokens?: Record<string, string>;
  /** The Python path from LabFlow Settings, for Call Python. Not a secret; it rides with the run. */
  pythonPath?: string;
}
export interface DiscoveredResource { resource: string; via: 'usb' | 'serial' | 'mdns' | 'sim'; description: string;
  /** A serial port that does not look like an instrument (no USB adapter behind it). Listed last, in its own group. */
  other?: boolean }   // discover.ts imports this

// ---- Panel events for event structures -------------------------------

export type UiEventType = 'valueChange' | 'mouseDown' | 'keyDown' | 'panelClose';
/** One panel event a running event structure handles. itemId 'panel' is the panel itself. */
export interface UiEventRegistration { itemId: string; type: UiEventType }
/** A panel event as the engine receives it. */
export interface UiEvent { program: string; callPath: string; itemId: string; type: string; old?: unknown; new?: unknown; key?: string }

// ---- Panel references and property nodes -----------------------------

export type PropName = 'value' | 'visible' | 'disabled' | 'label' | 'tooltip' | 'tone' | 'min' | 'max' | 'format' | 'items' | 'history'
  | 'headers'
  // Chart and graph settings (src/shared/charts.ts CHART_PROP_NAMES).
  | import('../shared/charts').ChartPropName;
export type Tone = 'default' | 'ok' | 'warn' | 'bad' | 'accent';
export type ProgPropName = 'title' | 'panelWidth' | 'panelHeight' | 'state';
export type PanelAction = 'resetToDefault' | 'focus' | 'clearChart' | 'exportImage';

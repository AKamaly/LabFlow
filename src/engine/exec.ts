// The compiled form of a program, shared by the compiler, the scheduler and the structure runners.
// Other lanes see ExecGraph as opaque (contracts.ts); only the engine core reads these records.
import { parentDir } from '../shared/model/paths';
import type { FramePath, PanelItem, ProgramDoc, TunnelMode } from '../shared/model/types';
import type { DataType } from '../shared/types/datatype';
import type { ExecGraph } from './contracts';
import type { NodeContext, NodeDef, ResolvedPort } from './registry';

export type NodeRole = 'prim' | 'control' | 'indicator' | 'const' | 'sub' | 'for' | 'while' | 'case' | 'sequence' | 'event'
  | 'ext'        // a structure kind from src/engine/structures/ (run by its own module)
  | 'feedback';  // the read half of a Feedback Node inside a loop (inputs prev, i, init; output out)

/** Where a value goes when its producer finishes. `node` -1 means the frame's `@out`; `slot` is then the out-port index. */
export interface Consumer {
  node: number; slot: number; wireId: string;
  /** A widening wire's run-time conversion (wire-convert.ts); absent when the value passes unchanged. */
  conv?: (v: unknown) => unknown;
}

export interface ExecNode {
  idx: number;                 // position in the frame's stable topological order
  id: string;
  kind: string;
  title: string;
  role: NodeRole;
  def?: NodeDef<any>;
  config: any;                 // parsed config
  inputs: ResolvedPort[];
  outputs: ResolvedPort[];
  wired: boolean[];            // per input
  defaults: unknown[];         // per input: the value an unwired input takes
  outDefaults: unknown[];      // per output: the type default
  slotBase: number;            // slots[slotBase + k] holds input k
  consumers: Consumer[][];     // per output
  errIn: number;               // index of the `errIn` input, or -1
  errOut: number;              // index of the `errOut` output, or -1
  skipPass: number[];          // per output: the input it carries when errIn skips the node (same id and type), or -1
  item?: PanelItem;            // terminals
  value?: unknown;             // const
  subPath?: string;            // sub: absolute path of the child program
  struct?: ExecStruct;         // structures
  /** sub: runs the call itself instead of the fixed subPath (dynamic dispatch). */
  invoke?: (ins: unknown[], call: Call, rt: Runtime) => Promise<unknown[]>;
}

export interface ExecFrame {
  path: FramePath;
  nodes: ExecNode[];
  nSlots: number;
  pending: Int32Array;         // per node: the number of wired inputs
  starts: number[];            // nodes with no wired inputs
  inPorts: string[];           // `@in` outputs available in this frame
  inTypes: DataType[];
  inConsumers: Consumer[][];   // per `@in` port
  outPorts: string[];          // `@out` inputs wired in this frame
  outTypes: DataType[];
}

export interface InTunnel { id: string; mode: 'value' | 'index' | 'last'; outerIn: number; frameIn: number[]; elemDefault: unknown }
export interface OutTunnel { id: string; mode: TunnelMode; outerOut: number; frameOut: number[]; seqFrameIn: number[];
  default: unknown;
  /** Conditional loop tunnels: the frame output index of `cond:<id>`, or -1 (absent on other tunnels). */
  condOut?: number }
/**
 * A shift register, or a Feedback Node's memory (id `fb:<node>`, outerIn and outerOut -1). With no wire on outerIn the
 * register is uninitialized: it starts from the value it held when this loop last ended in the same program instance.
 */
export interface ShiftReg { id: string; outerIn: number; outerOut: number; frameIn: number; frameOut: number; default: unknown }

export interface ExecStruct {
  frames: ExecFrame[];
  countIn: number;             // for: outer input index of `count`
  selectIn: number;            // case: outer input index of `select`
  inTunnels: InTunnel[];
  outTunnels: OutTunnel[];
  shifts: ShiftReg[];
  iIn: number;                 // loops: frame input index of `i`, or -1
  stopOut: number;             // while: frame output index of `stop`
  stopWhen: boolean;
  matchers: ((v: unknown) => boolean)[];   // case: one per frame
  defaultFrame: number;        // case: index of the default frame, or -1
  event?: ExecEventInfo;       // event structure only
}

/** Event structure layout (user events and panel events). */
export interface ExecEventInfo {
  timeoutIn: number;                              // outer input index of `timeout`
  dynamic: { id: string; outerIn: number }[];     // dynamic registration ports `reg:<id>`
  frameFor: number[];                             // per dynamic slot: the frame that handles it, or -1
  timeoutFrame: number;                           // the isTimeout frame, or -1
  sourceIn: number[]; typeIn: number[]; dataIn: number[];   // per frame: `@in` index of source, type, data, or -1
  // Panel events. `panel` lists every (source, type) a frame handles; old/new/key are per frame `@in` indexes.
  panel: { source: string; type: string; frame: number }[];
  oldIn: number[]; newIn: number[]; keyIn: number[];
  oldNewDefault: unknown[];                       // per frame: the value old/new take when the event has none
}

export interface ExecProgram { path: string; dir: string; doc: ProgramDoc; items: Map<string, PanelItem>; top: ExecFrame }

export interface ExecGraphInternal { root: string; programs: Map<string, ExecProgram> }

/** The scheduler's view of the opaque ExecGraph. */
export function execGraph(g: ExecGraph): ExecGraphInternal {
  return g as unknown as ExecGraphInternal;
}

// ---- Paths (no node:path, so the compiler also runs outside Node) --------------------

/** The folder of `p` ('.' when it has none). Windows absolute paths work too (src/shared/model/paths.ts). */
export function dirOf(p: string): string {
  return parentDir(p) || '.';
}

/** The shared path joiner (src/shared/model/paths.ts), re-exported for the engine and main-process callers. */
export { resolvePath } from '../shared/model/paths';

// ---- Runtime shapes shared by the scheduler, the structure runners and subprogram calls -----

/** One execution context: which program, which call, and (for subprogram calls) its private panel state. */
export interface Call {
  prog: ExecProgram;
  callPath: string;                       // '' for the root; parentCallPath + '/' + nodeId for a subprogram call
  panel: Map<string, unknown> | null;     // null for the root: controls and indicators go through RunIO
  ctx: NodeContext;
  /** Per-node contexts for this call; filled by the scheduler on first use. */
  nodeCtx?: Map<ExecNode, NodeContext>;
  /**
   * The memory of the program instance this call runs in (subprogram-call.ts picks it from the program's
   * reentrancy). Absent: the scheduler uses the instance of (program, callPath).
   */
  inst?: InstanceMemory;
}

/** What one program instance remembers for the whole run: uninitialized shift registers, Feedback Nodes, node state. */
export interface InstanceMemory {
  /** Register values by `<frame path>\0<loop id>\0<register id>`. */
  values: Map<string, unknown>;
  /** Each node's NodeContext.state. */
  nodes: Map<ExecNode, Record<string, unknown>>;
  /** Non-reentrant programs: the end of the queue of calls waiting for this instance. */
  tail?: Promise<void>;
}

export function newInstanceMemory(): InstanceMemory {
  return { values: new Map(), nodes: new Map() };
}

export interface Runtime {
  graph: ExecGraphInternal;
  signal: AbortSignal;
  runFrame(frame: ExecFrame, inVals: unknown[], call: Call): Promise<unknown[]>;
  ctxFor(prog: ExecProgram): NodeContext;
  /** The run's memory for one program instance, by key (made on first use). Absent: every call gets fresh memory. */
  memory?(key: string): InstanceMemory;
}

/** A node failed and had no error output: the run ends with status 'error'. */
export class RunFailure extends Error {
  constructor(readonly program: string, readonly path: string, readonly nodeId: string, message: string) {
    super(message);
    this.name = 'RunFailure';
  }
}

/** Thrown to end the run with status 'stopped' (prog.stop). */
export class StopRun extends Error {
  constructor() {
    super('The program stopped itself.');
    this.name = 'StopRun';
  }
}

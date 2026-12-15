// The narrow hook the compiler and the structure runner give to structure kinds that live in their own modules
// (timed loop, conditional disable, in-place element, polymorphic calls, async calls). A kind compiles itself
// with the helpers in StructCompileApi and runs itself through StructureKindDef.run. Types only.
import type { Diagram, DiagramNode, Frame, FramePath, ProgramDoc, Wire } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import type { CompileError, CompileErrorCode } from '../contracts';
import type { Call, ExecFrame, ExecNode, ExecProgram, NodeRole, Runtime } from '../exec';
import type { NodeRegistry, ResolvedPort } from '../registry';

/** Symbol values for conditional disable expressions (`TARGET == "mac"`, `DEBUG == true`). */
export type Symbols = Record<string, string | number | boolean>;

/** Options for compile(). All optional. */
export interface CompileOptions {
  /** Project symbols for conditional disable. TARGET defaults to the host platform ('mac', 'windows', 'linux'). */
  symbols?: Symbols;
  /**
   * Reads a non-program document (a `.lfpoly` polymorphic program). Without it the compiler asks getDoc and
   * accepts what it returns when its format is `labflow.poly`.
   */
  getFile?: (absPath: string) => unknown;
}

export interface FrameOut { type: DataType | undefined; wireId: string }
export interface FrameResult { frame: ExecFrame; out: Map<string, FrameOut> }
export type Built = { node: ExecNode; ok: boolean };
export type WireTypes = Map<string, DataType | undefined>;

export interface StructCompileApi {
  readonly reg: NodeRegistry;
  readonly symbols: Symbols;
  readonly program: ExecProgram;
  /** The frame being compiled ('' for the top diagram). */
  readonly path: FramePath;
  /** The diagram of the frame being compiled (for fan-out checks). */
  readonly diagram: Diagram;
  titleOf(dn: DiagramNode): string;
  shell(dn: DiagramNode, role: NodeRole): ExecNode;
  err(code: CompileErrorCode, message: string, extra?: { nodeId?: string; wireId?: string; frame?: FramePath }): void;
  knownPorts(en: ExecNode, inc: Map<string, Wire>, ports: Set<string>): boolean;
  checkAssign(en: ExecNode, inputs: ResolvedPort[], inc: Map<string, Wire>, wt: WireTypes, frame?: FramePath): boolean;
  finish(en: ExecNode, inputs: ResolvedPort[], outputs: ResolvedPort[], inc: Map<string, Wire>): ExecNode;
  /** Records a widening wire into a frame's `@out` and converts its value at run time (from, to: the two types). */
  coercion(frame: FramePath, wireId: string, from: DataType, to: DataType): void;
  /** The frame path of frame `f` of structure `dn`. */
  framePath(dn: DiagramNode, f: Frame): FramePath;
  /** Compiles one frame of `dn` with the given `@in` ports. */
  compileFrame(dn: DiagramNode, f: Frame, inTypes: WireTypes): FrameResult;
  /** The one type every frame's wire into a tunnel fits (case rules). Reports and returns undefined when none does. */
  unify(got: { o?: FrameOut; frame: FramePath }[], title: string, id: string, nodeId: string): DataType | undefined;
  /**
   * Compiles `dn` with the built-in loop/case rules (tunnels, shift registers, stop), as structure `role`, with
   * extra `@in` ports. The caller then takes the node over (sets its role to 'ext').
   */
  buildStructure(dn: DiagramNode, inc: Map<string, Wire>, wt: WireTypes,
    as: { role: 'for' | 'while' | 'case' | 'sequence'; extraIn?: [string, DataType][] }): Built;
  /** Compiles a program once (cached). 'busy' means it is on the current call chain (recursion). */
  compileProgram(absPath: string): ExecProgram | undefined | 'busy';
  /** Why compileProgram gave undefined for this path (not a program, refused by a prebuilt source), if known. */
  whyMissing(absPath: string): string | undefined;
  /** A program document, without compiling it. */
  getDoc(absPath: string): ProgramDoc | undefined;
  /** A non-program document (see CompileOptions.getFile). */
  getFile(absPath: string): unknown;
  /**
   * Compiles `doc` (a changed copy of the program at `path`) under graph key `key`, and gives the errors it had
   * instead of reporting them. Cached by key.
   */
  specialize(key: string, path: string, doc: ProgramDoc): { prog: ExecProgram | 'busy'; errors: CompileError[] };
  resolve(rel: string): string;
}

export interface StructureKindDef {
  kind: string;
  title: string;
  /** One paragraph for docs/node-reference.md, in our own words. */
  doc: string;
  /** Compiles a node of this kind. `inc` are the wires into it, `wt` their types (undefined: a broken source). */
  compile(api: StructCompileApi, dn: DiagramNode, inc: Map<string, Wire>, wt: WireTypes, unknownSrc: boolean): Built;
  /** Runs a compiled node. `ins` and the result are indexed like the node's inputs and outputs. */
  run(n: ExecNode, ins: unknown[], at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> | unknown[];
}

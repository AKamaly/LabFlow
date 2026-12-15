// The narrow interface between the compiler and node kinds that compile themselves (classes) or
// programs that arrive already compiled (packed libraries). compile.ts implements it; the class and
// packed-library modules only use it, so they never reach into the compiler's internals.
import type { DiagramNode, FramePath, ProgramDoc, Wire } from '../shared/model/types';
import type { GlobalsDoc } from '../shared/model/globals';
import type { DataType } from '../shared/types/datatype';
import type { CompileErrorCode } from './contracts';
import type { ExecNode, ExecProgram, NodeRole } from './exec';
import type { ResolvedPort } from './registry';
import type { TypeGetter } from '../shared/model/typedef';

export interface BuildErrorPlace { nodeId?: string; wireId?: string; program?: string; frame?: FramePath }

/** What a self-compiling node kind sees while the compiler builds one of its nodes. */
export interface NodeBuildApi {
  readonly dn: DiagramNode;
  /** The program being compiled (its `path` and `dir`). */
  readonly prog: ExecProgram;
  readonly frame: FramePath;
  /** The node's display title (its label, else the catalog title). */
  readonly title: string;
  /** Wires into the node, by input port id. */
  readonly incoming: Map<string, Wire>;
  /** The type each incoming wire brings; undefined when its source is broken (already reported). */
  readonly wireTypes: Map<string, DataType | undefined>;
  /** True when any incoming wire has a broken source. */
  readonly unknownSrc: boolean;
  /** Reports a compile error. The place defaults to this node in this frame of this program. */
  error(code: CompileErrorCode, message: string, place?: BuildErrorPlace): void;
  /** The raw doc at an absolute path from the compile's doc source (class files arrive this way). */
  readDoc(absPath: string): ProgramDoc | unknown | undefined;
  /** Compiles another program into the graph (once). 'busy' means it is being compiled further up the chain. */
  compileProgram(absPath: string): ExecProgram | undefined | 'busy';
  /** Reports wires into ports outside `ids`. False when any were found. */
  knownPorts(ids: Iterable<string>): boolean;
  /** Checks wire types against the resolved inputs and records coercions. False on a mismatch (reported). */
  checkAssign(inputs: ResolvedPort[]): boolean;
  /** Builds the ExecNode with its ports, defaults and consumer lists. `patch` sets config, subPath, invoke and so on. */
  node(role: NodeRole, inputs: ResolvedPort[], outputs: ResolvedPort[], patch?: Partial<ExecNode>): ExecNode;
  /** Memory shared by every builder for this one compile. */
  readonly scratch: Map<string, unknown>;
  /** Runs `task` after the whole graph is compiled (it may compile more programs and defer more tasks). */
  defer(task: () => void): void;
  /** Every program compiled so far. */
  programs(): Iterable<ExecProgram>;
}

export type NodeBuilder = (api: NodeBuildApi) => { node: ExecNode; ok: boolean };

/** A program that arrives compiled: `main` plus every program it calls. Or a plain refusal message. */
export type Prebuilt = { main: ExecProgram; programs: ExecProgram[] } | { error: string };

import type { CompileOptions as StructureCompileOptions } from './structures/api';

export interface CompileOptions extends StructureCompileOptions {
  /** Answers paths that are not source files (programs inside a packed library). Undefined means "not mine". */
  prebuilt?(absPath: string): Prebuilt | undefined;
  /** Reads the typedefs (`.lftype`, by absolute path) that programs refer to. */
  getType?: TypeGetter;
  /** A shared values file (.lfglobals) by absolute path, for global.read and global.write. */
  globals?(absPath: string): GlobalsDoc | undefined;
}

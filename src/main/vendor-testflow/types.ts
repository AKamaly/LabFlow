// Copied from TestFlow's own code.
// Source file: lib/import/types.ts
// Only edits: the types import path points at ./types, and long dashes in comments became commas.
/**
 * The interface between parsing and everything downstream. Parsers never emit
 * AiWorkflowNode directly, they emit ImportedProject, so a future desktop
 * reader built on the TestStand Engine COM API can drop in unchanged.
 */

export type ImportFileKind =
  | "teststand-xml"
  | "teststand-binary"
  | "lvproj"
  | "lvlib"
  | "vi"
  | "llb"
  | "unknown";

export type ImportSourceKind =
  | "teststand-xml"
  | "teststand-binary"
  | "labview-project"
  | "labview-vi";

/** One file pulled out of the drop, already read into memory. */
export interface ImportFile {
  /** Path within the archive, or the bare filename for a loose file. */
  path: string;
  bytes: Uint8Array;
}

/**
 * What a diagnostic is telling the user, and the distinction that matters.
 *
 * - `full`   , read.
 * - `partial`, STRUCTURE was lost. Something the file said could not be
 *               carried into the workflow at all.
 * - `bind`   , read faithfully, but not runnable until the user or the
 *               binding pass supplies something the source file never held
 *               (which instrument a step drove, what a variable is worth).
 *               Separate from `partial` because a fidelity tier's promise is
 *               about structure: an imported step that needs an instrument
 *               chosen has lost nothing, and reporting it as a partial read
 *               would make every honest import look damaged.
 * - `failed` , unreadable.
 */
export type ImportDiagnosticLevel = "full" | "partial" | "bind" | "failed";

export interface ImportDiagnostic {
  level: ImportDiagnosticLevel;
  file: string;
  message: string;
}

export interface ImportedLimit {
  /** Name of the step this limit came from, keeps the plan table traceable. */
  stepName: string;
  parameter: string;
  low?: number;
  high?: number;
  unit?: string;
  /** TestStand comparison type, e.g. "GELE", "EQ", "GT". */
  comparison?: string;
}

export type ImportedControl =
  | { kind: "loop"; iterations?: number; role: "start" | "end" }
  | { kind: "if"; condition?: string }
  /**
   * `inlined` records what the READER saw, not what the skeleton did with it.
   * Since D-T1 the skeleton never inlines a call into the document: the callee
   * is its own named sequence and this is a `SequenceCall` node. The flat
   * projection in `to-nodes.ts` is the only thing that still splices.
   */
  | { kind: "call"; target: string; inlined: boolean };

export interface ImportedStep {
  /** Stable within one import; becomes the AiWorkflowNode id. */
  id: string;
  name: string;
  /** Raw source step type, e.g. "NumericLimitTest", "SequenceCall". */
  sourceType: string;
  /** Nesting depth; 0 at sequence top level. */
  depth: number;
  group?: "setup" | "main" | "cleanup";
  /** The module this step invokes, when it invokes one. */
  module?: { adapter: string; path?: string; entry?: string };
  limits: ImportedLimit[];
  /** Literal parameters read from the source, passed to the AI as hints. */
  parameters: Record<string, string | number | boolean>;
  control?: ImportedControl;
}

export type InstrumentHintOrigin =
  | "visa-alias"
  | "ivi-logical"
  | "daqmx-channel"
  | "vi-name";

export interface InstrumentHint {
  raw: string;
  origin: InstrumentHintOrigin;
}

export interface ImportedProject {
  name: string;
  kind: ImportSourceKind;
  steps: ImportedStep[];
  instrumentHints: InstrumentHint[];
  diagnostics: ImportDiagnostic[];
}

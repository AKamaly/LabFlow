// The compiler: checks a program and every subprogram it calls, and builds the ExecGraph the scheduler runs.
// Each frame is checked on its own. Execution order inside a frame is a stable topological sort, ties broken
// by (y, x, id). Messages are plain language and name the node title and the port label.
import { z } from 'zod';
import { baseName } from '../shared/model/paths';
import { dataTypeSchema } from '../shared/model/schema';
import { resolveDocTypes } from '../shared/model/typedef';
import { FRAME_IN, FRAME_OUT, type Diagram, type DiagramNode, type Frame, type FramePath, type PortRef, type ProgramDoc,
  type Wire } from '../shared/model/types';
import { defaultValue, isAssignable, isNumericScalar, typeEquals, typeLabel, type DataType } from '../shared/types/datatype';
import type { CompileOptions, NodeBuildApi } from './compile-ext';
import type { CompileError, CompileErrorCode, CompileResult, ExecGraph } from './contracts';
import { dirOf, resolvePath, type Consumer, type ExecEventInfo, type ExecFrame, type ExecNode, type ExecProgram, type ExecStruct,
  type InTunnel, type NodeRole, type OutTunnel, type ShiftReg } from './exec';
import { declaredPorts, parseConfig, resolvePorts, type NodeDef, type NodeRegistry, type ResolvedPort } from './registry';
import type { FrameOut, FrameResult, StructCompileApi, Symbols } from './structures/api';
import { compileGenericCall } from './structures/generic';
import { defaultSymbols, structureKind } from './structures/kinds';
import { converter } from './wire-convert';
import { withArticle } from './structures/words';
import { CASE_SELECT_KINDS, caseFrameLabel, caseMatchers } from './case-match';
import { checkPanelEvent, eventKey, eventName, MIXED_OLD_NEW, oldNewType } from './ui-events/spec';
import type { CompileEnv } from './registry';

export type { CompileError, CompileErrorCode, CompileResult, ExecGraph } from './contracts';
export type { CompileOptions, NodeBuildApi, NodeBuilder, Prebuilt } from './compile-ext';

type Coercion = { program: string; frame: FramePath; wireId: string };

/** Node kinds the compiler handles itself (not in the registry). */
export const BUILTIN_KINDS = ['terminal', 'const', 'sub', 'loop.for', 'loop.while', 'case', 'sequence', 'event'] as const;

const STRUCT_TITLES: Record<string, string> = { 'loop.for': 'For Loop', 'loop.while': 'While Loop', case: 'Case', sequence: 'Sequence',
  event: 'Event Structure' };
const STRUCT_ROLES: Record<string, NodeRole> = { 'loop.for': 'for', 'loop.while': 'while', case: 'case', sequence: 'sequence' };

const VOID: DataType = { k: 'void' };
const I32: DataType = { k: 'i32' };

const tunnelSchema = z.object({
  id: z.string().min(1),
  dir: z.enum(['in', 'out']),
  mode: z.enum(['value', 'index', 'last', 'conditional', 'concat']).default('value'),
  useDefault: z.boolean().optional(),
});
const structSchema = z.object({
  tunnels: z.array(tunnelSchema).default([]),
  shifts: z.array(z.object({ id: z.string().min(1), type: dataTypeSchema })).default([]),
  stopWhen: z.enum(['true', 'false']).default('true'),
  /** For loops: a stop terminal inside that ends the loop early. */
  stopTerminal: z.boolean().default(false),
  /** Case: text selectors match without regard to case. */
  ignoreCase: z.boolean().default(false),
});
/** The diagram kind a Feedback Node takes once its loop has split it (see rewriteFeedback). */
const FEEDBACK_IN_LOOP = '@feedback';
const FEEDBACK_TITLE = 'Feedback Node';
const eventSchema = z.object({
  tunnels: z.array(tunnelSchema).default([]),
  dynamic: z.array(z.object({ id: z.string().min(1) })).default([]),
});
const constSchema = z.object({ type: dataTypeSchema, value: z.unknown() });
const subSchema = z.object({ path: z.string().min(1) });

function zodMessage(e: z.ZodError): string {
  const issue = e.issues[0];
  const where = issue.path.length ? `${issue.path.map(String).join('.')}: ` : '';
  return `${where}${issue.message}`;
}

/** The shared wording helper (structures/words.ts), re-exported for nodes and classes. */
export { withArticle } from './structures/words';

/** ' (it is a ...)' for a known non-program file format, else ''. */
function formatNoun(format: unknown): string {
  const nouns: Record<string, string> = {
    'labflow.poly': 'a polymorphic program; use it through a Polymorphic Call', 'labflow.class': 'a class',
    'labflow.type': 'a type definition', 'labflow.project': 'a project', 'labflow.globals': 'a shared values file',
    'labflow.control': 'a custom control',
  };
  return typeof format === 'string' && nouns[format] ? ` (it is ${nouns[format]})` : '';
}

// ---- Entry points ----------------------------------------------------------------

export function compile(rootPath: string, getDoc: (absPath: string) => ProgramDoc | undefined, reg: NodeRegistry,
  opts: CompileOptions = {}): CompileResult {
  const c = new Compiler(getDoc, reg, opts);
  c.root(rootPath);
  c.runDeferred();
  if (c.errors.length) return { ok: false, errors: c.errors, coercions: c.coercions };
  c.attachFrameOutConversions();
  const graph = { root: rootPath, programs: c.programs } as unknown as ExecGraph;
  return { ok: true, graph, coercions: c.coercions };
}

export interface PortInfo { type: DataType; label: string }

/**
 * Resolved port types for every node of the root program, even when it has errors.
 * `ref.node` may be `@in` or `@out` for the frame boundary. Used by create-subprogram-from-selection.
 */
export function describePorts(rootPath: string, getDoc: (absPath: string) => ProgramDoc | undefined, reg: NodeRegistry,
  opts: CompileOptions = {}): (frame: FramePath, ref: PortRef, dir: 'in' | 'out') => PortInfo | undefined {
  const c = new Compiler(getDoc, reg, opts);
  c.root(rootPath);
  return (frame, ref, dir) => {
    const f = c.frames.get(`${rootPath}\0${frame}`);
    if (!f) return undefined;
    if (ref.node === FRAME_IN) {
      const k = f.inPorts.indexOf(ref.port);
      return k < 0 ? undefined : { type: f.inTypes[k], label: ref.port.replace(/^(tun|sr):/, '') };
    }
    if (ref.node === FRAME_OUT) {
      const k = f.outPorts.indexOf(ref.port);
      return k < 0 ? undefined : { type: f.outTypes[k], label: ref.port.replace(/^(tun|sr):/, '') };
    }
    const n = f.nodes.find((x) => x.id === ref.node);
    const p = (dir === 'out' ? n?.outputs : n?.inputs)?.find((x) => x.id === ref.port);
    if (!n || !p) return undefined;
    const label = n.role === 'control' || n.role === 'indicator' ? n.item!.label : p.label;
    return { type: p.type, label };
  };
}

// ---- The compiler ----------------------------------------------------------------

class Compiler {
  errors: CompileError[] = [];
  coercions: Coercion[] = [];
  /** Conversions for coerced wires into a frame's `@out` (shift registers, tunnels), keyed program, frame, wire. */
  private outConvs = new Map<string, (v: unknown) => unknown>();
  programs = new Map<string, ExecProgram>();
  frames = new Map<string, ExecFrame>();
  private state = new Map<string, 'busy' | 'done' | 'missing'>();
  /** Why a path is missing, when a prebuilt source refused it. */
  readonly why = new Map<string, string>();
  /** Shared memory and deferred tasks for self-compiling node kinds (compile-ext.ts). */
  readonly scratch = new Map<string, unknown>();
  readonly deferred: (() => void)[] = [];
  private specErrors = new Map<string, CompileError[]>();
  readonly symbols: Symbols;

  constructor(readonly getDoc: (absPath: string) => ProgramDoc | undefined, readonly reg: NodeRegistry,
    readonly opts: CompileOptions = {}) {
    this.symbols = { ...defaultSymbols(), ...opts.symbols };
  }

  /**
   * Records a widening wire (I1). Wires into node inputs get their converter when the frame's consumers are built;
   * wires into a frame's `@out` are typed by the structure only after the frame is built, so they are kept here and
   * attached by attachFrameOutConversions.
   */
  coerceWire(program: string, frame: FramePath, wireId: string, from: DataType, to: DataType): void {
    this.coercions.push({ program, frame, wireId });
    this.outConvs.set(`${program}\0${frame}\0${wireId}`, converter(from, to));
  }

  /** Puts each recorded `@out` conversion on its consumer (frames are keyed program, frame path). */
  attachFrameOutConversions(): void {
    if (!this.outConvs.size) return;
    for (const [key, f] of this.frames) {
      const lists = [...f.inConsumers, ...f.nodes.flatMap((n) => n.consumers)];
      for (const list of lists) {
        for (const c of list) {
          if (c.node >= 0) continue;
          const conv = this.outConvs.get(`${key}\0${c.wireId}`);
          if (conv) c.conv = conv;
        }
      }
    }
  }

  runDeferred(): void {
    while (this.deferred.length) this.deferred.shift()!();
  }

  /** A non-program document (a .lfpoly), from opts.getFile or else getDoc. */
  getFile(path: string): unknown {
    return this.opts.getFile ? this.opts.getFile(path) : (this.getDoc(path) as unknown);
  }

  /** Compiles a changed copy of a program under its own key (type-generic call sites). Errors are returned, not reported. */
  specialize(key: string, path: string, doc: ProgramDoc): { prog: ExecProgram | 'busy'; errors: CompileError[] } {
    const s = this.state.get(key);
    if (s === 'busy') return { prog: 'busy', errors: [] };
    // A generic program that calls itself with ever new types would never finish compiling.
    if (s === undefined && [...this.state].filter(([k, v]) => v === 'busy' && k.startsWith(`${path}<`)).length >= 4) {
      return { prog: 'busy', errors: [] };
    }
    if (s === 'done') return { prog: this.programs.get(key)!, errors: this.specErrors.get(key) ?? [] };
    this.state.set(key, 'busy');
    const prog: ExecProgram = { path, dir: dirOf(path), doc, items: new Map(doc.panel.items.map((i) => [i.id, i])),
      top: undefined as unknown as ExecFrame };
    this.programs.set(key, prog);
    const mark = this.errors.length;
    prog.top = new FrameCompiler(this, prog, doc.diagram, '', null).run().frame;
    const errors = this.errors.splice(mark);
    this.state.set(key, 'done');
    this.specErrors.set(key, errors);
    return { prog, errors };
  }

  /** A shared values file (.lfglobals) by absolute path. */
  globalsOf(absPath: string) {
    return this.opts.globals?.(absPath);
  }

  root(path: string): void {
    if (this.program(path) === undefined) {
      const why = this.why.get(path);
      this.errors.push({ code: 'missing-subprogram', program: path, frame: '',
        message: why ? `${why[0].toUpperCase()}${why.slice(1)}` : `The program ${path} could not be read.` });
    }
  }

  /** Compiles a program once. 'busy' means it is being compiled further up the call chain (recursion). */
  program(path: string): ExecProgram | undefined | 'busy' {
    const s = this.state.get(path);
    if (s === 'busy') return 'busy';
    if (s === 'missing') return undefined;
    if (s === 'done') return this.programs.get(path);
    const pre = this.opts.prebuilt?.(path);
    if (pre) {
      if ('error' in pre) {
        this.state.set(path, 'missing');
        this.why.set(path, pre.error);
        return undefined;
      }
      for (const p of [pre.main, ...pre.programs]) {
        if (this.state.get(p.path) === 'done') continue;
        this.programs.set(p.path, p);
        this.state.set(p.path, 'done');
      }
      return this.programs.get(pre.main.path);
    }
    const raw = this.getDoc(path);
    if (!raw) {
      this.state.set(path, 'missing');
      return undefined;
    }
    // The run's doc map also carries .lfpoly, class and other files: those are not programs (I6).
    const format = (raw as { format?: unknown }).format;
    if (format !== 'labflow.program' || !raw.panel || !raw.diagram) {
      this.state.set(path, 'missing');
      this.why.set(path, `the file ${path} is not a program${formatNoun(format)}.`);
      return undefined;
    }
    // Typedef references become their types before anything is checked.
    const typed = resolveDocTypes(raw, dirOf(path), this.opts.getType);
    for (const e of typed.errors) {
      this.errors.push({ code: 'missing-typedef', program: path, frame: e.frame, ...(e.nodeId ? { nodeId: e.nodeId } : {}), message: e.message });
    }
    const doc = typed.doc;
    this.state.set(path, 'busy');
    const prog: ExecProgram = { path, dir: dirOf(path), doc, items: new Map(doc.panel.items.map((i) => [i.id, i])),
      top: undefined as unknown as ExecFrame };
    this.programs.set(path, prog);
    prog.top = new FrameCompiler(this, prog, doc.diagram, '', null).run().frame;
    this.state.set(path, 'done');
    return prog;
  }
}

type Err = (code: CompileErrorCode, message: string, extra?: { nodeId?: string; wireId?: string; frame?: FramePath }) => void;

/** Compiles one frame. `inTypes` lists the `@in` ports (undefined type = exists, but its source is broken). */
class FrameCompiler {
  private byId: Map<string, DiagramNode>;
  private incoming = new Map<string, Map<string, Wire>>();
  private valid: Wire[] = [];
  private srcTypes = new Map<string, DataType>();
  private resolvedOut = new Set<string>();
  readonly err: Err;

  constructor(private c: Compiler, private prog: ExecProgram, private d: Diagram, private path: FramePath,
    private inTypes: Map<string, DataType | undefined> | null) {
    this.byId = new Map(d.nodes.map((n) => [n.id, n]));
    this.err = (code, message, extra = {}) => {
      const { frame, ...rest } = extra;
      c.errors.push({ code, program: prog.path, frame: frame ?? path, ...rest, message });
    };
    if (inTypes) for (const [p, t] of inTypes) if (t) this.srcTypes.set(`${FRAME_IN}\0${p}`, t);
  }

  run(): FrameResult {
    const { d, err } = this;
    const inFrame = this.inTypes !== null;
    for (const w of d.wires) {
      const fromOk = this.byId.has(w.from.node) || (inFrame && w.from.node === FRAME_IN);
      const toOk = this.byId.has(w.to.node) || (inFrame && w.to.node === FRAME_OUT);
      if (!fromOk || !toOk) {
        err('type-mismatch', `Wire ${w.id} is not connected at both ends.`, { wireId: w.id });
        continue;
      }
      let m = this.incoming.get(w.to.node);
      if (!m) this.incoming.set(w.to.node, (m = new Map()));
      if (m.has(w.to.port)) {
        const tn = this.byId.get(w.to.node);
        const who = tn ? this.titleOf(tn) : 'The frame border';
        err('multiple-sources', `${who}: input ${w.to.port} has more than one wire.`,
          { nodeId: tn ? tn.id : undefined, wireId: w.id });
        continue;
      }
      m.set(w.to.port, w);
      this.valid.push(w);
    }

    const { order, cyclic } = topoOrder(d.nodes, this.valid);
    if (cyclic.length) {
      err('cycle', `These nodes feed each other in a circle: ${cyclic.map((n) => `${this.titleOf(n)} (${n.id})`).join(', ')}. `
        + 'Carry a value from one iteration to the next with a shift register instead.', { nodeId: cyclic[0].id });
    }

    const nodes: ExecNode[] = [];
    const execById = new Map<string, ExecNode>();
    for (const dn of order) {
      const r = this.buildNode(dn);
      r.node.idx = nodes.length;
      nodes.push(r.node);
      execById.set(dn.id, r.node);
      if (r.ok) {
        this.resolvedOut.add(dn.id);
        for (const p of r.node.outputs) this.srcTypes.set(`${dn.id}\0${p.id}`, p.type);
      }
    }

    const out = new Map<string, FrameOut>();
    for (const [port, w] of this.incoming.get(FRAME_OUT) ?? []) out.set(port, { type: this.srcType(w), wireId: w.id });

    // Runtime layout.
    const inPorts = this.inTypes ? [...this.inTypes.keys()] : [];
    const inTypes = this.inTypes ? [...this.inTypes.values()].map((t) => t ?? VOID) : [];
    const outPorts = [...out.keys()];
    const outTypes = [...out.values()].map((o) => o.type ?? VOID);
    let nSlots = 0;
    for (const n of nodes) {
      n.slotBase = nSlots;
      nSlots += n.inputs.length;
    }
    const pending = new Int32Array(nodes.length);
    const inConsumers: Consumer[][] = inPorts.map(() => []);
    for (const w of this.valid) {
      let list: Consumer[] | undefined;
      if (w.from.node === FRAME_IN) {
        list = inConsumers[inPorts.indexOf(w.from.port)];
      } else {
        const from = execById.get(w.from.node)!;
        list = from.consumers[from.outputs.findIndex((p) => p.id === w.from.port)];
      }
      if (!list) continue;
      if (w.to.node === FRAME_OUT) {
        list.push({ node: -1, slot: outPorts.indexOf(w.to.port), wireId: w.id });
      } else {
        const to = execById.get(w.to.node)!;
        const k = to.inputs.findIndex((p) => p.id === w.to.port);
        if (k < 0) continue;
        const c: Consumer = { node: to.idx, slot: to.slotBase + k, wireId: w.id };
        // I1: a widening wire (i32 into f64, number into i64, anything into variant) converts its value on delivery.
        const from = this.srcTypes.get(`${w.from.node}\0${w.from.port}`);
        if (from && isAssignable(from, to.inputs[k].type) === 'coerce') c.conv = converter(from, to.inputs[k].type);
        list.push(c);
        pending[to.idx]++;
      }
    }
    const starts: number[] = [];
    for (let i = 0; i < nodes.length; i++) if (pending[i] === 0) starts.push(i);
    const frame: ExecFrame = { path: this.path, nodes, nSlots, pending, starts, inPorts, inTypes, inConsumers, outPorts, outTypes };
    this.c.frames.set(`${this.prog.path}\0${this.path}`, frame);
    return { frame, out };
  }

  /** The type a wire brings, or undefined when its source is broken (reported once, here or at the source). */
  private srcType(w: Wire): DataType | undefined {
    const t = this.srcTypes.get(`${w.from.node}\0${w.from.port}`);
    if (t) return t;
    if (w.from.node === FRAME_IN) {
      if (!this.inTypes?.has(w.from.port)) {
        this.err('type-mismatch', `Wire ${w.id} reads "${w.from.port}", which this frame does not have.`, { wireId: w.id });
      }
      return undefined;
    }
    if (this.resolvedOut.has(w.from.node)) {
      const n = this.byId.get(w.from.node)!;
      this.err('type-mismatch', `${this.titleOf(n)} has no output "${w.from.port}".`, { nodeId: n.id, wireId: w.id });
    }
    return undefined;
  }

  titleOf(dn: DiagramNode): string {
    if (dn.label) return dn.label;
    if (dn.kind === 'terminal') return this.prog.items.get(String(dn.config['item']))?.label ?? 'Terminal';
    if (dn.kind === 'const') return 'Constant';
    if (dn.kind === 'sub') {
      const p = String(dn.config['path'] ?? '');
      return baseName(p).replace(/\.lfp$/, '') || 'Subprogram';
    }
    if (dn.kind === FEEDBACK_IN_LOOP) return this.c.reg.get('feedback')?.title ?? FEEDBACK_TITLE;
    return STRUCT_TITLES[dn.kind] ?? structureKind(dn.kind)?.title ?? this.c.reg.get(dn.kind)?.title ?? dn.kind;
  }

  private shell(dn: DiagramNode, role: NodeRole): ExecNode {
    return { idx: 0, id: dn.id, kind: dn.kind, title: this.titleOf(dn), role, config: {}, inputs: [], outputs: [], wired: [],
      defaults: [], outDefaults: [], slotBase: 0, consumers: [], errIn: -1, errOut: -1, skipPass: [] };
  }

  private finish(en: ExecNode, inputs: ResolvedPort[], outputs: ResolvedPort[], inc: Map<string, Wire>): ExecNode {
    en.inputs = inputs;
    en.outputs = outputs;
    en.wired = inputs.map((p) => inc.has(p.id));
    en.defaults = inputs.map((p) => (p.default !== undefined ? p.default : defaultValue(p.type)));
    en.outDefaults = outputs.map((p) => defaultValue(p.type));
    en.consumers = outputs.map(() => []);
    en.errIn = inputs.findIndex((p) => p.id === 'errIn' && p.type.k === 'error');
    en.errOut = outputs.findIndex((p) => p.id === 'errOut' && p.type.k === 'error');
    en.skipPass = outputs.map((o, k) => (k === en.errOut ? -1 : inputs.findIndex((p) => p.id === o.id && typeEquals(p.type, o.type))));
    return en;
  }

  /** Reports wires into ports the node does not have. Returns false when any were found. */
  private knownPorts(en: ExecNode, inc: Map<string, Wire>, ports: Set<string>): boolean {
    let ok = true;
    for (const [port, w] of inc) {
      if (!ports.has(port)) {
        this.err('type-mismatch', `${en.title} has no input "${port}".`, { nodeId: en.id, wireId: w.id });
        ok = false;
      }
    }
    return ok;
  }

  /** Checks wire types against resolved inputs, records coercions. */
  private checkAssign(en: ExecNode, inputs: ResolvedPort[], inc: Map<string, Wire>, wt: Map<string, DataType | undefined>,
    frame: FramePath = this.path): boolean {
    let ok = true;
    for (const p of inputs) {
      const w = inc.get(p.id);
      const t = wt.get(p.id);
      if (!w || !t) continue;
      const a = isAssignable(t, p.type);
      if (a === false) {
        this.err('type-mismatch', `${en.title}: input ${p.label} needs ${withArticle(typeLabel(p.type))}, `
          + `but the wire brings ${withArticle(typeLabel(t))}.`, { nodeId: en.id, wireId: w.id });
        ok = false;
      } else if (a === 'coerce') {
        this.c.coercions.push({ program: this.prog.path, frame, wireId: w.id });   // converted on its consumer (run())
      }
    }
    return ok;
  }

  private buildNode(dn: DiagramNode): { node: ExecNode; ok: boolean } {
    const inc = this.incoming.get(dn.id) ?? new Map<string, Wire>();
    const wt = new Map<string, DataType | undefined>();
    let unknownSrc = false;
    for (const [port, w] of inc) {
      const t = this.srcType(w);
      wt.set(port, t);
      if (!t) unknownSrc = true;
    }
    switch (dn.kind) {
      case 'terminal':
        return this.buildTerminal(dn, inc, wt);
      case 'const':
        return this.buildConst(dn, inc);
      case 'sub':
        return this.buildSub(dn, inc, wt, unknownSrc);
      case 'loop.for':
      case 'loop.while':
      case 'case':
      case 'sequence':
        return this.buildStructure(dn, inc, wt);
      case 'event':
        return this.buildEvent(dn, inc, wt);
      case FEEDBACK_IN_LOOP:
        return this.buildFeedback(dn, inc, wt);
      case 'feedback': {
        const en = this.shell(dn, 'feedback');
        this.err('bad-config', `${en.title}: put it directly inside a For, While or Timed Loop. It gives the value its input had `
          + 'on the previous iteration, so it needs a loop around it.', { nodeId: dn.id });
        return { node: en, ok: false };
      }
      default: {
        const ext = structureKind(dn.kind);
        if (ext) return ext.compile(this.api(), dn, inc, wt, unknownSrc);
        return this.buildPrim(dn, inc, wt, unknownSrc);
      }
    }
  }

  /** The helpers a structure kind in its own module compiles with (structures/api.ts). */
  private api(): StructCompileApi {
    const c = this.c;
    return {
      reg: c.reg, symbols: c.symbols, program: this.prog, path: this.path, diagram: this.d,
      titleOf: (dn) => this.titleOf(dn),
      shell: (dn, role) => this.shell(dn, role),
      err: this.err,
      knownPorts: (en, inc, ports) => this.knownPorts(en, inc, ports),
      checkAssign: (en, inputs, inc, wt, frame) => this.checkAssign(en, inputs, inc, wt, frame),
      finish: (en, inputs, outputs, inc) => this.finish(en, inputs, outputs, inc),
      whyMissing: (absPath) => c.why.get(absPath),
      coercion: (frame, wireId, from, to) => {
        c.coerceWire(this.prog.path, frame, wireId, from, to);
      },
      framePath: (dn, f) => `${this.path ? `${this.path}/` : ''}${dn.id}/${f.id}`,
      compileFrame: (dn, f, types) =>
        new FrameCompiler(c, this.prog, f.diagram, `${this.path ? `${this.path}/` : ''}${dn.id}/${f.id}`, types).run(),
      unify: (got, title, id, nodeId) => this.unify(got, title, id, nodeId),
      buildStructure: (dn, inc, wt, as) => this.buildStructure(dn, inc, wt, as),
      compileProgram: (p) => c.program(p),
      getDoc: (p) => c.getDoc(p),
      getFile: (p) => c.getFile(p),
      specialize: (key, p, doc) => c.specialize(key, p, doc),
      resolve: (rel) => resolvePath(this.prog.dir, rel),
    };
  }

  private buildPrim(dn: DiagramNode, inc: Map<string, Wire>, wt: Map<string, DataType | undefined>, unknownSrc: boolean):
    { node: ExecNode; ok: boolean } {
    const en = this.shell(dn, 'prim');
    const def = this.c.reg.get(dn.kind);
    if (!def) {
      this.err('unknown-node', `This diagram uses a node kind "${dn.kind}" that LabFlow does not know.`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
    en.def = def;
    if (def.compileNode) return def.compileNode(this.buildApi(dn, def, inc, wt, unknownSrc));
    let raw: Record<string, unknown> = dn.config;
    if (def.inferConfig) {
      const env: CompileEnv = { program: this.prog.path, dir: this.prog.dir, doc: this.prog.doc, items: this.prog.items,
        globals: (p) => this.c.globalsOf(p) };
      const inferred = def.inferConfig(dn.config ?? {}, Object.fromEntries(wt), env);
      if ('error' in inferred) {
        this.err('type-mismatch', `${en.title}: ${inferred.error}`,
          { nodeId: dn.id, wireId: inferred.input ? inc.get(inferred.input)?.id : undefined });
        return { node: en, ok: false };
      }
      raw = inferred.config;
    }
    const parsed = parseConfig(def, raw);
    if (!parsed.ok) {
      this.err('bad-config', `${en.title}: ${parsed.error.replace(/^[^:]+: bad config: /, 'bad settings: ')}`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
    en.config = parsed.config;
    const decl = declaredPorts(def, parsed.config);
    let ok = this.knownPorts(en, inc, new Set(decl.inputs.map((p) => p.id)));
    for (const p of decl.inputs) {
      if (!inc.has(p.id) && !p.optional && p.default === undefined) {
        this.err('unwired-required', `${en.title}: input ${p.label} needs a wire.`, { nodeId: dn.id });
        ok = false;
      }
    }
    if (!ok || unknownSrc) return { node: en, ok: false };
    const inTypes: Record<string, DataType> = {};
    for (const [port, t] of wt) inTypes[port] = t!;
    const r = resolvePorts(def, parsed.config, inTypes);
    if ('error' in r) {
      this.resolveError(en, r.error, decl.inputs.map((p) => ({ id: p.id, label: p.label })), inc);
      return { node: en, ok: false };
    }
    if (!this.checkAssign(en, r.inputs, inc, wt)) return { node: en, ok: false };
    this.finish(en, r.inputs, r.outputs, inc);
    return { node: en, ok: true };
  }

  /** The compile-ext.ts view of this frame for a node kind that compiles itself (classes). */
  private buildApi(dn: DiagramNode, def: NodeDef<any>, inc: Map<string, Wire>, wt: Map<string, DataType | undefined>,
    unknownSrc: boolean): NodeBuildApi {
    const c = this.c;
    const title = this.titleOf(dn);
    return {
      dn, prog: this.prog, frame: this.path, title, incoming: inc, wireTypes: wt, unknownSrc,
      error: (code, message, place = {}) => {
        const { program, frame, ...rest } = place;
        c.errors.push({ code, program: program ?? this.prog.path, frame: frame ?? this.path, nodeId: dn.id, ...rest, message });
      },
      readDoc: (abs) => c.getDoc(abs),
      compileProgram: (abs) => c.program(abs),
      knownPorts: (ids) => this.knownPorts(this.shell(dn, 'prim'), inc, new Set(ids)),
      checkAssign: (inputs) => this.checkAssign({ ...this.shell(dn, 'prim'), title }, inputs, inc, wt),
      node: (role, inputs, outputs, patch = {}) => {
        const en = this.shell(dn, role);
        if (role === 'prim') en.def = def;
        Object.assign(en, patch);
        return this.finish(en, inputs, outputs, inc);
      },
      scratch: c.scratch,
      defer: (task) => c.deferred.push(task),
      programs: () => c.programs.values(),
    };
  }

  /** Turns a resolvePorts error ("num.add: input b needs a number, got text") into a plain message on the wire. */
  private resolveError(en: ExecNode, raw: string, ports: { id: string; label: string }[], inc: Map<string, Wire>): void {
    const msg = raw.replace(/^[^:]+: /, '');
    const m = /input (\S+) needs a (number|list), got (.+)$/.exec(msg);
    if (m) {
      const p = ports.find((x) => x.id === m[1]);
      this.err('type-mismatch', `${en.title}: input ${p?.label ?? m[1]} needs a ${m[2]}, but the wire brings ${withArticle(m[3])}.`,
        { nodeId: en.id, wireId: inc.get(m[1])?.id });
      return;
    }
    const ids = [...msg.matchAll(/inputs? (\S+?)(?=\s|$)/g)].map((x) => x[1]);
    const wire = [...ids].reverse().map((id) => inc.get(id)).find(Boolean);
    let text = msg;
    for (const p of ports) text = text.replace(new RegExp(`\\b(inputs?|and) ${p.id}\\b`, 'g'), `$1 ${p.label}`);
    this.err('type-mismatch', `${en.title}: ${text}.`, { nodeId: en.id, wireId: wire?.id });
  }

  private buildTerminal(dn: DiagramNode, inc: Map<string, Wire>, wt: Map<string, DataType | undefined>): { node: ExecNode; ok: boolean } {
    const item = this.prog.items.get(String(dn.config['item']));
    if (!item) {
      const en = this.shell(dn, 'control');
      this.err('missing-terminal', `Terminal ${dn.id} points to a panel item that does not exist (${String(dn.config['item'])}).`,
        { nodeId: dn.id });
      return { node: en, ok: false };
    }
    if (item.role === 'control') {
      const en = this.shell(dn, 'control');
      en.item = item;
      const ok = this.knownPorts(en, inc, new Set());
      this.finish(en, [], [{ id: 'value', label: item.label, type: item.type, optional: false }], inc);
      return { node: en, ok };
    }
    const en = this.shell(dn, 'indicator');
    en.item = item;
    const inputs: ResolvedPort[] = [{ id: 'value', label: item.label, type: item.type, optional: true }];
    let ok = this.knownPorts(en, inc, new Set(['value']));
    ok = this.checkAssign(en, inputs, inc, wt) && ok;
    this.finish(en, inputs, [], inc);
    return { node: en, ok };
  }

  private buildConst(dn: DiagramNode, inc: Map<string, Wire>): { node: ExecNode; ok: boolean } {
    const en = this.shell(dn, 'const');
    const r = constSchema.safeParse(dn.config);
    if (!r.success) {
      this.err('bad-config', `Constant ${dn.id}: bad settings: ${zodMessage(r.error)}`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
    en.config = r.data;
    en.value = r.data.value === undefined ? defaultValue(r.data.type) : r.data.value;
    const ok = this.knownPorts(en, inc, new Set());
    this.finish(en, [], [{ id: 'value', label: 'value', type: r.data.type, optional: false }], inc);
    return { node: en, ok };
  }

  private buildSub(dn: DiagramNode, inc: Map<string, Wire>, wt: Map<string, DataType | undefined>, unknownSrc: boolean):
    { node: ExecNode; ok: boolean } {
    const en = this.shell(dn, 'sub');
    const r = subSchema.safeParse(dn.config);
    if (!r.success) {
      this.err('bad-config', `${en.title}: bad settings: ${zodMessage(r.error)}`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
    en.config = r.data;
    const abs = resolvePath(this.prog.dir, r.data.path);
    en.subPath = abs;
    const generic = this.c.getDoc(abs);
    if (generic?.generic) return compileGenericCall(this.api(), en, dn, inc, wt, unknownSrc, abs, generic);
    const child = this.c.program(abs);
    if (child === 'busy') {
      this.err('recursive-subprogram', `${en.title}: this subprogram calls itself (${abs}). A program cannot call itself, `
        + 'directly or through other subprograms.', { nodeId: dn.id });
      return { node: en, ok: false };
    }
    if (!child) {
      this.err('missing-subprogram', `${en.title}: ${this.c.why.get(abs) ?? `the subprogram ${abs} was not found.`}`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
    if (!dn.label) en.title = child.doc.name;
    let ok = true;
    const ports = (ids: string[], prefix: string, optional: boolean): ResolvedPort[] => ids.flatMap((id) => {
      const item = child.items.get(id);
      if (!item) {
        this.err('missing-terminal', `${en.title}: its connector names panel item "${id}", which does not exist.`, { nodeId: dn.id });
        ok = false;
        return [];
      }
      return [{ id: `${prefix}${id}`, label: item.label, type: item.type, optional }];
    });
    const inputs = ports(child.doc.connector.inputs, 'in:', true);
    const outputs = ports(child.doc.connector.outputs, 'out:', false);
    ok = this.knownPorts(en, inc, new Set(inputs.map((p) => p.id))) && ok;
    if (!unknownSrc) ok = this.checkAssign(en, inputs, inc, wt) && ok;
    this.finish(en, inputs, outputs, inc);
    return { node: en, ok: ok && !unknownSrc };
  }

  // ---- Structures ----------------------------------------------------------------

  private buildStructure(dn: DiagramNode, inc: Map<string, Wire>, wt: Map<string, DataType | undefined>,
    as?: { role: NodeRole; extraIn?: [string, DataType][] }): { node: ExecNode; ok: boolean } {
    const role = as?.role ?? STRUCT_ROLES[dn.kind];
    const en = this.shell(dn, role);
    const title = en.title;
    const bad = (msg: string) => {
      this.err('bad-config', `${title}: ${msg}`, { nodeId: dn.id });
      return { node: en, ok: false };
    };
    const parsed = structSchema.safeParse(dn.config ?? {});
    if (!parsed.success) return bad(`bad settings: ${zodMessage(parsed.error)}`);
    const cfg = parsed.data;
    en.config = cfg;
    const frames = dn.frames ?? [];
    const isLoop = role === 'for' || role === 'while';
    if (isLoop && frames.length !== 1) return bad('a loop needs exactly one frame.');
    if (!isLoop && frames.length === 0) return bad('it needs at least one frame.');
    if (!isLoop && cfg.shifts.length) return bad('only loops can have shift registers.');
    const ids = new Set<string>();
    for (const x of [...cfg.tunnels, ...cfg.shifts]) {
      if (ids.has(x.id)) return bad(`the tunnel or shift register id "${x.id}" is used twice.`);
      ids.add(x.id);
    }

    let ok = true;
    const inputs: ResolvedPort[] = [];
    const outputs: ResolvedPort[] = [];
    const known = new Set<string>();
    const frameIn = new Map<string, DataType | undefined>();
    const mismatch = (msg: string, wireId?: string, frame?: FramePath) => {
      this.err('type-mismatch', `${title}: ${msg}`, { nodeId: dn.id, wireId, frame });
      ok = false;
    };

    let selType: DataType | undefined;
    if (role === 'for') {
      known.add('count');
      inputs.push({ id: 'count', label: 'count', type: I32, optional: true });
      const t = wt.get('count');
      if (t && !isNumericScalar(t)) mismatch(`input count needs a number, but the wire brings ${withArticle(typeLabel(t))}.`, inc.get('count')!.id);
    }
    if (role === 'case') {
      known.add('select');
      if (!inc.has('select')) {
        this.err('unwired-required', 'Case: the selector needs a wire.', { nodeId: dn.id });
        ok = false;
      } else {
        selType = wt.get('select');
        if (selType && !CASE_SELECT_KINDS.has(selType.k)) {
          mismatch(`the selector needs true/false, an integer, text, a choice or an error, but the wire brings ${withArticle(typeLabel(selType))}.`,
            inc.get('select')!.id);
          selType = undefined;
        }
      }
      inputs.push({ id: 'select', label: 'selector', type: selType ?? { k: 'bool' }, optional: false });
    }

    const inTun = cfg.tunnels.filter((t) => t.dir === 'in');
    const outTun = cfg.tunnels.filter((t) => t.dir === 'out');
    for (const t of cfg.tunnels) {
      if (t.mode !== 'conditional' && t.mode !== 'concat') continue;
      const what = t.mode === 'conditional' ? 'conditional' : 'concatenating';
      if (t.dir === 'in') return bad(`tunnel ${t.id} comes in, so it cannot be ${what}; only tunnels out of a loop can.`);
      if (!isLoop) return bad(`tunnel ${t.id} cannot be ${what}; only tunnels out of a loop can.`);
    }
    for (const t of inTun) {
      const port = `tun:${t.id}`;
      known.add(port);
      const w = inc.get(port);
      const T = w ? wt.get(port) : undefined;
      if (!w) {
        this.err('unwired-required', `${title}: tunnel ${t.id} needs a wire from outside.`, { nodeId: dn.id });
        ok = false;
      }
      let inner = T;
      if (T && isLoop && t.mode === 'index') {
        if (T.k !== 'array') {
          mismatch(`tunnel ${t.id} steps through a list, but the wire brings ${withArticle(typeLabel(T))}.`, w!.id);
          inner = undefined;
        } else {
          inner = T.of;
        }
      }
      if (!T) ok = false;
      inputs.push({ id: port, label: `tunnel ${t.id}`, type: T ?? VOID, optional: false });
      frameIn.set(port, inner);
    }
    for (const s of cfg.shifts) {
      const port = `sr:${s.id}`;
      known.add(port);
      inputs.push({ id: port, label: `shift register ${s.id}`, type: s.type, optional: true });
      frameIn.set(port, s.type);
    }
    if (isLoop) frameIn.set('i', I32);
    for (const [port, t] of as?.extraIn ?? []) frameIn.set(port, t);
    // Feedback Nodes directly inside the loop: each becomes a register `fb:<id>` (structures/registers.ts).
    const feedback = isLoop ? this.rewriteFeedback(frames[0].diagram) : { diagram: undefined, nodes: [] };
    for (const fb of feedback.nodes) frameIn.set(`fb:${fb.id}`, fb.type);
    ok = this.knownPorts(en, inc, known) && ok;
    ok = this.checkAssign(en, inputs.filter((p) => p.id.startsWith('sr:')), inc, wt) && ok;

    const fpath = (f: Frame) => `${this.path ? `${this.path}/` : ''}${dn.id}/${f.id}`;
    const sub = (f: Frame, types: Map<string, DataType | undefined>) =>
      new FrameCompiler(this.c, this.prog, f.diagram, fpath(f), types).run();
    const outIds = new Set(outTun.map((t) => t.id));
    const shiftById = new Map(cfg.shifts.map((s) => [s.id, s]));
    const results: FrameResult[] = [];
    const tunnelTypes = new Map<string, DataType | undefined>();   // out tunnel id -> its type (case, sequence)

    const hasStop = role === 'while' || (role === 'for' && cfg.stopTerminal);
    const condIds = new Set(outTun.filter((t) => t.mode === 'conditional').map((t) => t.id));
    const fbById = new Map(feedback.nodes.map((x) => [x.id, x]));
    if (isLoop) {
      const f = frames[0];
      const fr = feedback.diagram
        ? new FrameCompiler(this.c, this.prog, feedback.diagram, fpath(f), frameIn).run()
        : sub(f, frameIn);
      results.push(fr);
      for (const [port, o] of fr.out) {
        if (port === 'stop' && hasStop) {
          if (o.type && o.type.k !== 'bool') {
            mismatch(`the stop condition needs a true/false value, but the wire brings ${withArticle(typeLabel(o.type))}.`, o.wireId, fpath(f));
          }
        } else if (port.startsWith('cond:') && condIds.has(port.slice(5))) {
          if (o.type && o.type.k !== 'bool') {
            mismatch(`the condition of tunnel ${port.slice(5)} needs a true/false value, but the wire brings ${withArticle(typeLabel(o.type))}.`,
              o.wireId, fpath(f));
          }
        } else if (port.startsWith('fb:') && fbById.has(port.slice(3))) {
          const fb = fbById.get(port.slice(3))!;
          if (o.type) {
            const a = isAssignable(o.type, fb.type);
            if (a === false) {
              this.err('type-mismatch', `${fb.title}: it holds ${withArticle(typeLabel(fb.type))}, but the wire brings `
                + `${withArticle(typeLabel(o.type))}. Change its type in the Inspector.`, { nodeId: fb.id, wireId: o.wireId, frame: fpath(f) });
              ok = false;
            } else if (a === 'coerce') {
              this.c.coerceWire(this.prog.path, fpath(f), o.wireId, o.type, fb.type);
            }
          }
        } else if (port.startsWith('sr:') && shiftById.has(port.slice(3))) {
          const s = shiftById.get(port.slice(3))!;
          if (o.type) {
            const a = isAssignable(o.type, s.type);
            if (a === false) {
              mismatch(`shift register ${s.id} holds ${withArticle(typeLabel(s.type))}, but the wire brings ${withArticle(typeLabel(o.type))}.`,
                o.wireId, fpath(f));
            } else if (a === 'coerce') {
              this.c.coerceWire(this.prog.path, fpath(f), o.wireId, o.type, s.type);
            }
          }
        } else if (!(port.startsWith('tun:') && outIds.has(port.slice(4)))) {
          mismatch(`there is no output "${port}" inside.`, o.wireId, fpath(f));
        }
      }
      if (hasStop && !fr.out.has('stop')) {
        this.err('unwired-required', `${title}: the stop condition needs a wire.`, { nodeId: dn.id });
        ok = false;
      }
      for (const fb of feedback.nodes) {
        if (!fr.out.has(`fb:${fb.id}`)) {
          this.err('unwired-required', `${fb.title}: its input needs a wire (the value to give on the next iteration).`,
            { nodeId: fb.id, frame: fpath(f) });
          ok = false;
        }
      }
      for (const id of condIds) {
        if (!fr.out.has(`cond:${id}`)) {
          this.err('unwired-required', `${title}: tunnel ${id} is conditional, so its condition needs a wire inside.`, { nodeId: dn.id });
          ok = false;
        }
      }
      if (role === 'for' && !inc.has('count') && !inTun.some((t) => t.mode === 'index')) {
        this.err('unwired-required', 'For Loop: wire the count, or wire a list into a tunnel that steps through it.', { nodeId: dn.id });
        ok = false;
      }
      for (const t of outTun) {
        const o = fr.out.get(`tun:${t.id}`);
        if (!o) {
          this.err('unwired-required', `${title}: tunnel ${t.id} has no wire inside.`, { nodeId: dn.id });
          ok = false;
        }
        tunnelTypes.set(t.id, o?.type);
      }
    } else if (role === 'case') {
      for (const f of frames) results.push(sub(f, frameIn));
      results.forEach((fr, k) => {
        for (const [port, o] of fr.out) {
          if (!(port.startsWith('tun:') && outIds.has(port.slice(4)))) mismatch(`there is no output "${port}" inside.`, o.wireId, fpath(frames[k]));
        }
      });
      for (const t of outTun) {
        const port = `tun:${t.id}`;
        results.forEach((fr, k) => {
          if (!fr.out.has(port) && !t.useDefault) {
            this.err('case-output-unwired', `Case: tunnel ${t.id} is not wired in frame ${caseFrameLabel(frames[k])}. `
              + 'Wire it, or turn on Use Default If Unwired.', { nodeId: dn.id, frame: fpath(frames[k]) });
            ok = false;
          }
        });
        const got = results.map((fr, k) => ({ o: fr.out.get(port), frame: fpath(frames[k]) }));
        if (got.every((g) => !g.o)) {
          if (t.useDefault) {
            this.err('unwired-required', `Case: tunnel ${t.id} has no wire in any frame.`, { nodeId: dn.id });
          }
          ok = false;
          tunnelTypes.set(t.id, undefined);
          continue;
        }
        const T = this.unify(got, title, t.id, dn.id);
        if (!T) ok = false;
        tunnelTypes.set(t.id, T);
      }
    } else {
      // sequence: an out tunnel written in frame k is readable as @in.tun:<id> in later frames.
      const avail = new Map<string, DataType | undefined>();
      const firstWire = new Map<string, string>();
      frames.forEach((f, k) => {
        const types = new Map(frameIn);
        for (const [id, t] of avail) types.set(`tun:${id}`, t);
        const fr = sub(f, types);
        results.push(fr);
        for (const [port, o] of fr.out) {
          const id = port.slice(4);
          if (!(port.startsWith('tun:') && outIds.has(id))) {
            mismatch(`there is no output "${port}" inside.`, o.wireId, fpath(f));
            continue;
          }
          if (!avail.has(id)) {
            avail.set(id, o.type);
            firstWire.set(id, o.wireId);
          } else if (o.type && avail.get(id)) {
            const a = isAssignable(o.type, avail.get(id)!);
            if (a === false) {
              mismatch(`tunnel ${id} gets ${withArticle(typeLabel(avail.get(id)!))} in one frame and `
                + `${withArticle(typeLabel(o.type))} in another.`, o.wireId, fpath(frames[k]));
            } else if (a === 'coerce') {
              this.c.coerceWire(this.prog.path, fpath(f), o.wireId, o.type, avail.get(id)!);
            }
          }
        }
      });
      for (const t of outTun) {
        if (!avail.has(t.id)) {
          this.err('case-output-unwired', `Sequence: tunnel ${t.id} is not written in any frame.`, { nodeId: dn.id });
          ok = false;
        }
        tunnelTypes.set(t.id, avail.get(t.id));
      }
    }

    for (const t of outTun) {
      const inner = tunnelTypes.get(t.id);
      let outer = inner && isLoop && (t.mode === 'index' || t.mode === 'conditional') ? { k: 'array', of: inner } as DataType : inner;
      if (inner && isLoop && t.mode === 'concat' && inner.k !== 'array') {
        const o = results[0]?.out.get(`tun:${t.id}`);
        mismatch(`tunnel ${t.id} joins lists end to end, but the wire inside brings ${withArticle(typeLabel(inner))}.`, o?.wireId,
          frames[0] ? fpath(frames[0]) : undefined);
        outer = undefined;
      }
      if (!outer) ok = false;
      outputs.push({ id: `tun:${t.id}`, label: `tunnel ${t.id}`, type: outer ?? VOID, optional: false });
    }
    for (const s of cfg.shifts) outputs.push({ id: `sr:${s.id}`, label: `shift register ${s.id}`, type: s.type, optional: false });

    // Case matching.
    let matchers: ((v: unknown) => boolean)[] = frames.map(() => () => false);
    let defaultFrame = -1;
    if (role === 'case') {
      const m = this.caseMatchers(dn, frames, selType, cfg.ignoreCase);
      if (!m) ok = false;
      else ({ matchers, defaultFrame } = m);
    }

    this.finish(en, inputs, outputs, inc);
    const fr = results.map((r) => r.frame);
    const outerIn = (port: string) => inputs.findIndex((p) => p.id === port);
    const outerOut = (port: string) => outputs.findIndex((p) => p.id === port);
    const struct: ExecStruct = {
      frames: fr,
      countIn: outerIn('count'),
      selectIn: outerIn('select'),
      inTunnels: inTun.map((t): InTunnel => {
        const port = `tun:${t.id}`;
        const inner = frameIn.get(port);
        return { id: t.id, mode: (isLoop ? t.mode : 'value') as InTunnel['mode'], outerIn: outerIn(port), frameIn: fr.map((f) => f.inPorts.indexOf(port)),
          elemDefault: inner ? defaultValue(inner) : undefined };
      }),
      outTunnels: outTun.map((t): OutTunnel => {
        const port = `tun:${t.id}`;
        const k = outerOut(port);
        const ot: OutTunnel = { id: t.id, mode: isLoop ? t.mode : 'value', outerOut: k, frameOut: fr.map((f) => f.outPorts.indexOf(port)),
          seqFrameIn: fr.map((f) => (role === 'sequence' ? f.inPorts.indexOf(port) : -1)), default: defaultValue(outputs[k].type) };
        if (isLoop && t.mode === 'conditional') ot.condOut = fr[0].outPorts.indexOf(`cond:${t.id}`);
        return ot;
      }),
      shifts: [
        ...cfg.shifts.map((s): ShiftReg => ({
          id: s.id, outerIn: outerIn(`sr:${s.id}`), outerOut: outerOut(`sr:${s.id}`),
          frameIn: fr[0].inPorts.indexOf(`sr:${s.id}`), frameOut: fr[0].outPorts.indexOf(`sr:${s.id}`), default: defaultValue(s.type),
        })),
        ...feedback.nodes.map((fb): ShiftReg => ({
          id: `fb:${fb.id}`, outerIn: -1, outerOut: -1,
          frameIn: fr[0].inPorts.indexOf(`fb:${fb.id}`), frameOut: fr[0].outPorts.indexOf(`fb:${fb.id}`), default: defaultValue(fb.type),
        })),
      ],
      iIn: isLoop ? fr[0].inPorts.indexOf('i') : -1,
      stopOut: hasStop ? fr[0].outPorts.indexOf('stop') : -1,
      stopWhen: cfg.stopWhen === 'true',
      matchers,
      defaultFrame,
    };
    en.struct = struct;
    return { node: en, ok };
  }

  // ---- Event structure (user events through dynamic registration, and panel events) ----

  private buildEvent(dn: DiagramNode, inc: Map<string, Wire>, wt: Map<string, DataType | undefined>): { node: ExecNode; ok: boolean } {
    const en = this.shell(dn, 'event');
    const title = en.title;
    const bad = (msg: string) => {
      this.err('bad-config', `${title}: ${msg}`, { nodeId: dn.id });
      return { node: en, ok: false };
    };
    const parsed = eventSchema.safeParse(dn.config ?? {});
    if (!parsed.success) return bad(`bad settings: ${zodMessage(parsed.error)}`);
    const cfg = parsed.data;
    en.config = cfg;
    const frames = dn.frames ?? [];
    if (!frames.length) return bad('it needs at least one frame.');
    const ids = new Set<string>();
    for (const x of [...cfg.tunnels, ...cfg.dynamic]) {
      if (ids.has(x.id)) return bad(`the id "${x.id}" is used twice.`);
      ids.add(x.id);
    }
    if (frames.filter((f) => f.isTimeout).length > 1) return bad('only one frame can handle the timeout.');

    let ok = true;
    const inputs: ResolvedPort[] = [{ id: 'timeout', label: 'timeout (ms)', type: I32, optional: true, default: -1 }];
    const outputs: ResolvedPort[] = [];
    const known = new Set<string>(['timeout']);
    const frameIn = new Map<string, DataType | undefined>();
    const payload = new Map<string, DataType | undefined>();
    for (const d of cfg.dynamic) {
      const port = `reg:${d.id}`;
      known.add(port);
      const T = wt.get(port);
      if (T && T.k !== 'userEvent') {
        this.err('type-mismatch', `${title}: dynamic events ${d.id} needs a user event, but the wire brings ${withArticle(typeLabel(T))}.`,
          { nodeId: dn.id, wireId: inc.get(port)!.id });
        ok = false;
      }
      if (inc.has(port) && !T) ok = false;
      payload.set(d.id, T && T.k === 'userEvent' ? T.of : undefined);
      inputs.push({ id: port, label: `dynamic events ${d.id}`, type: T ?? VOID, optional: true });
    }
    const inTun = cfg.tunnels.filter((t) => t.dir === 'in');
    const outTun = cfg.tunnels.filter((t) => t.dir === 'out');
    for (const t of inTun) {
      const port = `tun:${t.id}`;
      known.add(port);
      const T = inc.has(port) ? wt.get(port) : undefined;
      if (!inc.has(port)) this.err('unwired-required', `${title}: tunnel ${t.id} needs a wire from outside.`, { nodeId: dn.id });
      if (!T) ok = false;
      inputs.push({ id: port, label: `tunnel ${t.id}`, type: T ?? VOID, optional: false });
      frameIn.set(port, T);
    }
    ok = this.knownPorts(en, inc, known) && ok;
    const tt = wt.get('timeout');
    if (tt && !isNumericScalar(tt)) {
      this.err('type-mismatch', `${title}: input timeout needs a number, but the wire brings ${withArticle(typeLabel(tt))}.`,
        { nodeId: dn.id, wireId: inc.get('timeout')!.id });
      ok = false;
    }

    const fpath = (f: Frame) => `${this.path ? `${this.path}/` : ''}${dn.id}/${f.id}`;
    const frameFor = cfg.dynamic.map(() => -1);
    const panel: ExecEventInfo['panel'] = [];       // panel events
    const oldNewDefault: unknown[] = frames.map(() => undefined);
    const results: FrameResult[] = [];
    frames.forEach((f, fi) => {
      const types = new Map(frameIn);
      types.set('source', { k: 'string' });
      types.set('type', { k: 'string' });
      if (!f.isTimeout) {
        const events = f.events ?? [];
        if (!events.length) {
          this.err('bad-config', `${title}: frame "${f.id}" handles no events. Pick its events, or make it the timeout frame.`,
            { nodeId: dn.id });
          ok = false;
        }
        const data: (DataType | undefined)[] = [];
        const itemTypes: DataType[] = [];
        let hasPanel = false;
        let hasKey = false;
        for (const e of events) {
          if (e.type !== 'user') {
            // Panel events.
            const r = checkPanelEvent(e, this.prog.items);
            if (r.problem) {
              this.err('bad-config', `${title}: frame "${f.id}": ${r.problem}`, { nodeId: dn.id, frame: fpath(f) });
              ok = false;
              continue;
            }
            const prev = panel.find((p) => eventKey(p.source, p.type) === eventKey(e.source, e.type));
            if (prev && prev.frame !== fi) {
              this.err('bad-config', `${title}: the event ${eventName(e, this.prog.items)} is handled by two frames.`, { nodeId: dn.id });
              ok = false;
              continue;
            }
            if (!prev) panel.push({ source: e.source, type: e.type, frame: fi });
            hasPanel = true;
            if (r.item) itemTypes.push(r.item.type);
            if (e.type === 'keyDown') hasKey = true;
            continue;
          }
          const k = cfg.dynamic.findIndex((d) => d.id === e.source);
          if (k < 0) {
            this.err('bad-config', `${title}: frame "${f.id}" handles "${e.source}", which is not one of its dynamic events.`, { nodeId: dn.id });
            ok = false;
            continue;
          }
          if (frameFor[k] >= 0 && frameFor[k] !== fi) {
            this.err('bad-config', `${title}: dynamic events ${e.source} is handled by two frames.`, { nodeId: dn.id });
            ok = false;
            continue;
          }
          frameFor[k] = fi;
          data.push(payload.get(e.source));
        }
        const T = data[0];
        if (T && data.every((x) => x && typeEquals(x, T))) types.set('data', T);
        if (hasPanel) {
          const on = oldNewType(itemTypes);
          if (on === 'mixed') {
            const use = f.diagram.wires.find((w) => w.from.node === FRAME_IN && (w.from.port === 'old' || w.from.port === 'new'));
            if (use) {
              this.err('type-mismatch', MIXED_OLD_NEW, { nodeId: dn.id, wireId: use.id, frame: fpath(f) });
              ok = false;
            }
            types.set('old', undefined);
            types.set('new', undefined);
          } else {
            types.set('old', on);
            types.set('new', on);
            oldNewDefault[fi] = defaultValue(on);
          }
          if (hasKey) types.set('key', { k: 'string' });
        }
      }
      results.push(new FrameCompiler(this.c, this.prog, f.diagram, fpath(f), types).run());
    });

    const outIds = new Set(outTun.map((t) => t.id));
    results.forEach((fr, k) => {
      for (const [port, o] of fr.out) {
        if (!(port.startsWith('tun:') && outIds.has(port.slice(4)))) {
          this.err('type-mismatch', `${title}: there is no output "${port}" inside.`, { nodeId: dn.id, wireId: o.wireId, frame: fpath(frames[k]) });
          ok = false;
        }
      }
    });
    for (const t of outTun) {
      const port = `tun:${t.id}`;
      results.forEach((fr, k) => {
        if (!fr.out.has(port) && !t.useDefault) {
          this.err('case-output-unwired', `${title}: tunnel ${t.id} is not wired in frame "${frames[k].id}". `
            + 'Wire it, or turn on Use Default If Unwired.', { nodeId: dn.id, frame: fpath(frames[k]) });
          ok = false;
        }
      });
      const got = results.map((fr, k) => ({ o: fr.out.get(port), frame: fpath(frames[k]) }));
      let T: DataType | undefined;
      if (got.every((g) => !g.o)) {
        if (t.useDefault) this.err('unwired-required', `${title}: tunnel ${t.id} has no wire in any frame.`, { nodeId: dn.id });
      } else {
        T = this.unify(got, title, t.id, dn.id);
      }
      if (!T) ok = false;
      outputs.push({ id: port, label: `tunnel ${t.id}`, type: T ?? VOID, optional: false });
    }

    this.finish(en, inputs, outputs, inc);
    const fr = results.map((r) => r.frame);
    const outerIn = (port: string) => inputs.findIndex((p) => p.id === port);
    const at = (port: string) => fr.map((f) => f.inPorts.indexOf(port));
    const event: ExecEventInfo = {
      timeoutIn: outerIn('timeout'),
      dynamic: cfg.dynamic.map((d) => ({ id: d.id, outerIn: outerIn(`reg:${d.id}`) })),
      frameFor,
      timeoutFrame: frames.findIndex((f) => f.isTimeout),
      sourceIn: at('source'), typeIn: at('type'), dataIn: at('data'),
      panel, oldIn: at('old'), newIn: at('new'), keyIn: at('key'), oldNewDefault,
    };
    en.struct = {
      frames: fr, countIn: -1, selectIn: -1,
      inTunnels: inTun.map((t): InTunnel => ({ id: t.id, mode: 'value', outerIn: outerIn(`tun:${t.id}`),
        frameIn: at(`tun:${t.id}`), elemDefault: undefined })),
      outTunnels: outTun.map((t): OutTunnel => {
        const k = outputs.findIndex((p) => p.id === `tun:${t.id}`);
        return { id: t.id, mode: 'value', outerOut: k, frameOut: fr.map((f) => f.outPorts.indexOf(`tun:${t.id}`)),
          seqFrameIn: fr.map(() => -1), default: defaultValue(outputs[k].type) };
      }),
      shifts: [], iIn: -1, stopOut: -1, stopWhen: true, matchers: [], defaultFrame: -1, event,
    };
    return { node: en, ok };
  }

  // ---- Feedback Node ------------------------------------------------------------------

  /**
   * Splits each Feedback Node directly inside a loop frame into a register (`fb:<id>`, kept by the loop) and a node
   * that reads it: the wire into the node's `in` goes to `@out.fb:<id>` instead, and the node reads `@in.fb:<id>`
   * (input prev) and `@in.i` (to know the first iteration, when a wired initializer wins). So the value crosses
   * from one iteration to the next without a cycle in the frame.
   */
  private rewriteFeedback(d: Diagram): { diagram: Diagram | undefined; nodes: { id: string; type: DataType; title: string }[] } {
    const fbs = d.nodes.filter((n) => n.kind === 'feedback');
    if (!fbs.length) return { diagram: undefined, nodes: [] };
    const nodes: { id: string; type: DataType; title: string }[] = [];
    for (const n of fbs) {
      const t = dataTypeSchema.safeParse(n.config?.['type'] ?? { k: 'f64' });
      nodes.push({ id: n.id, type: t.success ? t.data : VOID, title: n.label || (this.c.reg.get('feedback')?.title ?? FEEDBACK_TITLE) });
    }
    const ids = new Set(fbs.map((n) => n.id));
    const wires: Wire[] = d.wires.map((w) => (ids.has(w.to.node) && w.to.port === 'in'
      ? { ...w, to: { node: FRAME_OUT, port: `fb:${w.to.node}` } } : w));
    for (const n of fbs) {
      wires.push({ id: `${n.id}#prev`, from: { node: FRAME_IN, port: `fb:${n.id}` }, to: { node: n.id, port: 'prev' } });
      wires.push({ id: `${n.id}#i`, from: { node: FRAME_IN, port: 'i' }, to: { node: n.id, port: 'i' } });
    }
    return {
      diagram: { ...d, nodes: d.nodes.map((n) => (ids.has(n.id) ? { ...n, kind: FEEDBACK_IN_LOOP } : n)), wires },
      nodes,
    };
  }

  /** The reading half of a Feedback Node inside a loop (rewriteFeedback): out = init on iteration 0 when wired, else prev. */
  private buildFeedback(dn: DiagramNode, inc: Map<string, Wire>, wt: Map<string, DataType | undefined>): { node: ExecNode; ok: boolean } {
    const en = this.shell(dn, 'feedback');
    en.kind = 'feedback';
    const parsed = dataTypeSchema.safeParse(dn.config?.['type'] ?? { k: 'f64' });
    if (!parsed.success) {
      this.err('bad-config', `${en.title}: bad settings: type: ${zodMessage(parsed.error)}`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
    const T = parsed.data;
    en.config = { type: T };
    const inputs: ResolvedPort[] = [
      { id: 'prev', label: 'previous value', type: T, optional: false },
      { id: 'i', label: 'i', type: I32, optional: false },
      { id: 'init', label: 'initial value', type: T, optional: true },
    ];
    let ok = this.knownPorts(en, inc, new Set(['prev', 'i', 'init']));
    ok = this.checkAssign(en, inputs, inc, wt) && ok;
    if (inc.has('init') && !wt.get('init')) ok = false;
    this.finish(en, inputs, [{ id: 'out', label: 'value', type: T, optional: false }], inc);
    return { node: en, ok };
  }

  /** Picks the one type every frame's wire fits, for a case out tunnel. */
  private unify(got: { o?: FrameOut; frame: FramePath }[], title: string, id: string, nodeId: string): DataType | undefined {
    const known = got.filter((g) => g.o?.type) as { o: { type: DataType; wireId: string }; frame: FramePath }[];
    if (known.length < got.filter((g) => g.o).length) return undefined;   // a broken source inside; reported there
    const T = known.map((g) => g.o.type).find((cand) => known.every((g) => isAssignable(g.o.type, cand) !== false));
    if (!T) {
      const first = known[0].o.type;
      const bad = known.find((g) => isAssignable(g.o.type, first) === false)!;
      this.err('type-mismatch', `${title}: tunnel ${id} gets ${withArticle(typeLabel(first))} in one frame and `
        + `${withArticle(typeLabel(bad.o.type))} in another.`, { nodeId, wireId: bad.o.wireId, frame: bad.frame });
      return undefined;
    }
    for (const g of known) {
      if (isAssignable(g.o.type, T) === 'coerce') this.c.coerceWire(this.prog.path, g.frame, g.o.wireId, g.o.type, T);
    }
    return T;
  }

  private caseMatchers(dn: DiagramNode, frames: Frame[], sel: DataType | undefined, ignoreCase = false):
    { matchers: ((v: unknown) => boolean)[]; defaultFrame: number } | null {
    const defaults = frames.flatMap((f, i) => (f.isDefault ? [i] : []));
    const bad = (msg: string) => {
      this.err('bad-config', `Case: ${msg}`, { nodeId: dn.id });
      return null;
    };
    if (defaults.length > 1) return bad('only one frame can be the default.');
    if (!sel) return null;
    const defaultFrame = defaults[0] ?? -1;
    const r = caseMatchers(sel, frames, { ignoreCase });
    if (!r.ok) return bad(r.error);
    const { matchers, covered } = r;
    if (defaultFrame < 0 && !covered) {
      this.err('case-no-default', 'Case: add a default frame, or cover every value the selector can take.', { nodeId: dn.id });
      return null;
    }
    return { matchers, defaultFrame };
  }
}



// ---- Stable topological order --------------------------------------------------------

function before(a: DiagramNode, b: DiagramNode): boolean {
  if (a.y !== b.y) return a.y < b.y;
  if (a.x !== b.x) return a.x < b.x;
  return a.id < b.id;
}

/** Kahn's algorithm with a (y, x, id) min-heap. Nodes on a cycle are returned in `cyclic` and appended last. */
function topoOrder(nodes: DiagramNode[], wires: Wire[]): { order: DiagramNode[]; cyclic: DiagramNode[] } {
  const idx = new Map(nodes.map((n, i) => [n.id, i]));
  const indeg = new Int32Array(nodes.length);
  const succ: number[][] = nodes.map(() => []);
  for (const w of wires) {
    const a = idx.get(w.from.node);
    const b = idx.get(w.to.node);
    if (a === undefined || b === undefined) continue;
    succ[a].push(b);
    indeg[b]++;
  }
  const heap: number[] = [];
  const less = (i: number, j: number) => before(nodes[heap[i]], nodes[heap[j]]);
  const push = (v: number) => {
    heap.push(v);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(i, p)) break;
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && less(l, m)) m = l;
        if (r < heap.length && less(r, m)) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  nodes.forEach((_, i) => {
    if (indeg[i] === 0) push(i);
  });
  const order: DiagramNode[] = [];
  const done = new Uint8Array(nodes.length);
  while (heap.length) {
    const i = pop();
    done[i] = 1;
    order.push(nodes[i]);
    for (const j of succ[i]) if (--indeg[j] === 0) push(j);
  }
  // Peel nodes that only lead out of a cycle, so the message lists the nodes on it.
  const onCycle = new Uint8Array(nodes.length);
  nodes.forEach((_, i) => {
    if (!done[i]) onCycle[i] = 1;
  });
  for (let changed = true; changed;) {
    changed = false;
    nodes.forEach((_, i) => {
      if (onCycle[i] && !succ[i].some((j) => onCycle[j])) {
        onCycle[i] = 0;
        changed = true;
      }
    });
  }
  const sorted = (xs: DiagramNode[]) => xs.sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0));
  const rest = sorted(nodes.filter((_, i) => !done[i]));
  return { order: [...order, ...rest], cyclic: sorted(nodes.filter((_, i) => onCycle[i] === 1)) };
}

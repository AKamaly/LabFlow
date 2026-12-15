// Test helpers for the engine core: small fake node defs, a program builder and an in-memory RunIO.
// The real node catalog lives in src/engine/nodes/ (another lane); these fakes only exist for tests.
import type { DataType } from '../shared/types/datatype';
import type { Diagram, DiagramNode, Frame, PanelItem, ProgramDoc, ControlKind } from '../shared/model/types';
import { newProgram } from '../shared/model/schema';
import { NodeRegistry, type NodeDef, type SessionPoolLike, type UiBridge } from './registry';
import type { RunEvent, RunIO } from './contracts';

export const F64: DataType = { k: 'f64' };
export const I32: DataType = { k: 'i32' };
export const BOOL: DataType = { k: 'bool' };
export const STR: DataType = { k: 'string' };
export const arr = (of: DataType): DataType => ({ k: 'array', of });

type Num = number | number[];
const lift = (f: (a: number, b: number) => number) => (a: Num, b: Num): Num => {
  if (Array.isArray(a) && Array.isArray(b)) return a.slice(0, Math.min(a.length, b.length)).map((x, i) => f(x, b[i]));
  if (Array.isArray(a)) return a.map((x) => f(x, b as number));
  if (Array.isArray(b)) return b.map((y) => f(a as number, y));
  return f(a, b);
};

function binary(kind: string, title: string, f: (a: number, b: number) => number): NodeDef {
  const op = lift(f);
  return {
    kind, title, category: 'Math', aliases: [], glyph: title[0], effects: 'pure', doc: `${title} (test fake).`,
    inputs: [{ id: 'a', label: 'a', type: { numeric: true } }, { id: 'b', label: 'b', type: { numeric: true } }],
    outputs: [{ id: 'result', label: 'result', type: { sameAs: 'a' } }],
    evaluate: (i) => ({ result: op(i['a'] as Num, i['b'] as Num) }),
  };
}

/** Fake defs: num.add, num.sub, num.mul, num.inc, cmp.ge, cmp.lt, time.wait, test.log, test.throw, test.err, prog.stop. */
export function fakeDefs(): NodeDef[] {
  return [
    binary('num.add', 'Add', (a, b) => a + b),
    binary('num.sub', 'Subtract', (a, b) => a - b),
    binary('num.mul', 'Multiply', (a, b) => a * b),
    {
      kind: 'num.inc', title: 'Increment', category: 'Math', aliases: [], glyph: '+1', effects: 'pure', doc: 'Adds one (test fake).',
      inputs: [{ id: 'x', label: 'x', type: { numeric: true } }],
      outputs: [{ id: 'result', label: 'result', type: { sameAs: 'x' } }],
      evaluate: (i) => ({ result: (i['x'] as number) + 1 }),
    },
    {
      kind: 'cmp.ge', title: 'Greater or Equal', category: 'Compare', aliases: [], glyph: '>=', effects: 'pure', doc: 'x >= y (test fake).',
      inputs: [{ id: 'x', label: 'x', type: F64 }, { id: 'y', label: 'y', type: F64 }],
      outputs: [{ id: 'result', label: 'result', type: BOOL }],
      evaluate: (i) => ({ result: (i['x'] as number) >= (i['y'] as number) }),
    },
    {
      kind: 'cmp.lt', title: 'Less Than', category: 'Compare', aliases: [], glyph: '<', effects: 'pure', doc: 'x < y (test fake).',
      inputs: [{ id: 'x', label: 'x', type: F64 }, { id: 'y', label: 'y', type: F64 }],
      outputs: [{ id: 'result', label: 'result', type: BOOL }],
      evaluate: (i) => ({ result: (i['x'] as number) < (i['y'] as number) }),
    },
    {
      kind: 'time.wait', title: 'Wait', category: 'Timing', aliases: [], glyph: 'W', effects: 'io', doc: 'Waits ms (test fake).',
      inputs: [{ id: 'ms', label: 'ms', type: F64 }, { id: 'pass', label: 'pass', type: { any: true }, default: 0 }],
      outputs: [{ id: 'pass', label: 'pass', type: { sameAs: 'pass' } }],
      evaluate: async (i, ctx) => {
        await ctx.clock.sleep(i['ms'] as number, ctx.signal);
        return { pass: i['pass'] };
      },
    },
    {
      kind: 'test.log', title: 'Log', category: 'Program', aliases: [], glyph: 'L', effects: 'io', doc: 'Logs its input (test fake).',
      inputs: [{ id: 'text', label: 'text', type: { any: true } }],
      outputs: [{ id: 'pass', label: 'pass', type: { sameAs: 'text' } }],
      evaluate: (i, ctx) => {
        ctx.log(String(i['text']));
        return { pass: i['text'] };
      },
    },
    {
      kind: 'test.throw', title: 'Fail', category: 'Program', aliases: [], glyph: '!', effects: 'pure', doc: 'Always throws (test fake).',
      inputs: [{ id: 'x', label: 'x', type: F64, default: 0 }],
      outputs: [{ id: 'y', label: 'y', type: F64 }],
      evaluate: () => {
        throw new Error('boom');
      },
    },
    {
      kind: 'test.err', title: 'Checked', category: 'Errors', aliases: [], glyph: 'E', effects: 'pure',
      doc: 'Doubles x; throws code 42 when x is negative (test fake).',
      inputs: [{ id: 'x', label: 'x', type: F64, default: 0 }, { id: 'errIn', label: 'error in', type: { k: 'error' }, optional: true }],
      outputs: [{ id: 'y', label: 'y', type: F64 }, { id: 'errOut', label: 'error out', type: { k: 'error' } }],
      evaluate: (i) => {
        const x = i['x'] as number;
        if (x < 0) throw Object.assign(new Error('negative'), { code: 42 });
        return { y: x * 2, errOut: i['errIn'] };
      },
    },
    {
      kind: 'prog.stop', title: 'Stop', category: 'Program', aliases: [], glyph: 'S', effects: 'pure', doc: 'Stops the run (test fake).',
      inputs: [], outputs: [], evaluate: () => ({}),
    },
  ];
}

export function fakeRegistry(extra: NodeDef[] = []): NodeRegistry {
  const reg = new NodeRegistry();
  for (const d of [...fakeDefs(), ...extra]) reg.register(d);
  return reg;
}

// ---- Program builder ----------------------------------------------------------------

let wireSeq = 0;

/** Builds one diagram (the top or a frame). Wires are written 'node.port' -> 'node.port'. */
export class DiagramBuilder {
  constructor(public d: Diagram = { nodes: [], wires: [], notes: [] }) {}

  node(id: string, kind: string, config: Record<string, unknown> = {}, x = 0, y = 0, extra: Partial<DiagramNode> = {}): this {
    this.d.nodes.push({ id, kind, x, y, config, ...extra });
    return this;
  }

  const(id: string, type: DataType, value: unknown, x = 0, y = 0): this {
    return this.node(id, 'const', { type, value }, x, y);
  }

  wire(from: string, to: string, id?: string): this {
    const [fn, ...fp] = from.split('.');
    const [tn, ...tp] = to.split('.');
    this.d.wires.push({ id: id ?? `w${++wireSeq}`, from: { node: fn, port: fp.join('.') }, to: { node: tn, port: tp.join('.') } });
    return this;
  }

  /** Adds a structure node with frames built by the callbacks. */
  struct(id: string, kind: string, config: Record<string, unknown>, frames: ((f: DiagramBuilder) => void)[],
    frameMeta: Partial<Omit<Frame, 'diagram'>>[] = [], x = 0, y = 0): this {
    const fr: Frame[] = frames.map((build, i) => {
      const fb = new DiagramBuilder();
      build(fb);
      return { id: `f${i}`, ...frameMeta[i], diagram: fb.d };
    });
    return this.node(id, kind, config, x, y, { frames: fr });
  }
}

export class ProgramBuilder extends DiagramBuilder {
  doc: ProgramDoc;

  constructor(name = 'P') {
    const doc = newProgram(name);
    super(doc.diagram);
    this.doc = doc;
    doc.id = `doc-${name}`;
  }

  private addItem(id: string, role: 'control' | 'indicator', type: DataType, value: unknown, kind?: ControlKind,
    props: Record<string, unknown> = {}): PanelItem {
    const item: PanelItem = {
      id, kind: kind ?? defaultKind(type, role), role, label: id, showLabel: true, x: 0, y: 0, w: 80, h: 24, type, value, props,
    };
    this.doc.panel.items.push(item);
    return item;
  }

  /** A control item `id` and its terminal node, also named `id`. */
  control(id: string, type: DataType = F64, value: unknown = 0, opts: { kind?: ControlKind; props?: Record<string, unknown>; x?: number; y?: number } = {}): this {
    this.addItem(id, 'control', type, value, opts.kind, opts.props);
    return this.node(id, 'terminal', { item: id }, opts.x ?? 0, opts.y ?? 0);
  }

  indicator(id: string, type: DataType = F64, opts: { kind?: ControlKind; x?: number; y?: number } = {}): this {
    this.addItem(id, 'indicator', type, defaultOf(type), opts.kind);
    return this.node(id, 'terminal', { item: id }, opts.x ?? 0, opts.y ?? 0);
  }

  connector(inputs: string[], outputs: string[]): this {
    this.doc.connector = { inputs, outputs };
    return this;
  }
}

function defaultKind(t: DataType, role: 'control' | 'indicator'): ControlKind {
  if (t.k === 'bool') return role === 'control' ? 'toggle' : 'led';
  if (t.k === 'string') return 'text';
  if (t.k === 'array') return 'array';
  return 'numeric';
}

function defaultOf(t: DataType): unknown {
  if (t.k === 'bool') return false;
  if (t.k === 'string') return '';
  if (t.k === 'array') return [];
  return 0;
}

// ---- In-memory RunIO ----------------------------------------------------------------

export interface MemIO extends RunIO {
  events: RunEvent[];
  controls: Record<string, unknown>;
  /** Latest value per `program|callPath|itemId`. */
  written: Map<string, unknown>;
  indicator(itemId: string, program?: string, callPath?: string): unknown;
  logs(): string[];
}

export function memIO(controls: Record<string, unknown> = {}): MemIO {
  const io: MemIO = {
    events: [],
    controls,
    written: new Map(),
    readControl: (_p, _c, itemId) => io.controls[itemId],
    writeIndicator: (p, c, itemId, value) => {
      io.written.set(`${p}|${c}|${itemId}`, value);
    },
    emit: (e) => {
      io.events.push(e);
    },
    ui: fakeUi(),
    sessions: noSessions(),
    indicator: (itemId, program, callPath = '') => {
      for (const [k, v] of io.written) {
        const [p, c, i] = k.split('|');
        if (i === itemId && c === callPath && (program === undefined || p === program)) return v;
      }
      return undefined;
    },
    logs: () => io.events.flatMap((e) => (e.t === 'log' ? [e.text] : [])),
  };
  return io;
}

export function fakeUi(): UiBridge {
  return {
    dialog: async () => undefined,
    printToPdf: async () => {
      throw new Error('No PDF printing in tests.');
    },
  };
}

export function noSessions(): SessionPoolLike {
  const no = async (): Promise<never> => {
    throw new Error('No instruments in tests.');
  };
  return {
    open: no, query: no, write: no, read: no, close: async () => {}, closeAll: async () => {}, clear: no, discover: async () => [],
    info: () => ({ resource: '', simulated: true }),
  };
}

/** Resolves with the promise's value, or rejects when it takes longer than ms. */
export function within<T>(ms: number, p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Did not settle within ${ms} ms.`)), ms);
    p.then((v) => {
      clearTimeout(t);
      resolve(v);
    }, (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

// The synthetic interop suite: decoded VIs written by hand in LabFlow's decoded model (src/interop/decoded.ts),
// with recorded inputs and the outputs the documented function behaviour gives. No VI file and no NI file is used.
// The translator tests, the function map coverage script and the fidelity scoreboard all run this suite.
//
// LabVIEW is a trademark of National Instruments.
import type { DataType } from '../../../src/shared/types/datatype';
import type { DecodedDiagram, DecodedNode, DecodedPanelObject, DecodedTerm, DecodedVi, DecodedWire } from '../../../src/interop/decoded';
import type { FidelityCase } from '../../../src/interop/fidelity';

export const F64: DataType = { k: 'f64' };
export const I32: DataType = { k: 'i32' };
export const BOOL: DataType = { k: 'bool' };
export const STR: DataType = { k: 'string' };
export const ERR: DataType = { k: 'error' };
export const list = (of: DataType): DataType => ({ k: 'array', of });

// ---- Builders ----------------------------------------------------------------------

export function ctl(id: string, type: DataType = F64, opts: Partial<DecodedPanelObject> = {}): DecodedPanelObject {
  return { id, role: 'control', style: styleFor(type, 'control'), label: id, x: 16, y: 16, type, ...opts };
}
export function ind(id: string, type: DataType = F64, opts: Partial<DecodedPanelObject> = {}): DecodedPanelObject {
  return { id, role: 'indicator', style: styleFor(type, 'indicator'), label: id, x: 240, y: 16, type, ...opts };
}
function styleFor(t: DataType, role: 'control' | 'indicator'): string {
  if (t.k === 'bool') return role === 'control' ? 'switch' : 'led';
  if (t.k === 'string') return 'string';
  if (t.k === 'array') return 'array';
  if (t.k === 'record') return 'cluster';
  if (t.k === 'error') return 'error';
  if (t.k === 'enum') return 'enum';
  return 'numeric';
}

export const term = (id: string, x?: number, y?: number): DecodedNode =>
  (x === undefined ? { id, kind: 'terminal', object: id } : { id, kind: 'terminal', object: id, x, y: y ?? 0 });
export const k = (id: string, type: DataType, value: unknown): DecodedNode => ({ id, kind: 'constant', type, value });

/** Terms from lists of input and output types (names optional, as `name:type` pairs). */
export function terms(ins: (DataType | [string, DataType])[], outs: (DataType | [string, DataType])[]): DecodedTerm[] {
  const mk = (dir: 'in' | 'out') => (t: DataType | [string, DataType], index: number): DecodedTerm =>
    Array.isArray(t) ? { dir, index, name: t[0], type: t[1] } : { dir, index, type: t };
  return [...ins.map(mk('in')), ...outs.map(mk('out'))];
}
export function fn(id: string, name: string, ins: (DataType | [string, DataType])[], outs: (DataType | [string, DataType])[],
  extra: Partial<Extract<DecodedNode, { kind: 'function' }>> = {}): DecodedNode {
  return { id, kind: 'function', name, terms: terms(ins, outs), ...extra };
}
export function subvi(id: string, name: string, ins: DataType[], outs: DataType[], extra: Partial<Extract<DecodedNode, { kind: 'subvi' }>> = {}): DecodedNode {
  return { id, kind: 'subvi', name, terms: terms(ins, outs), ...extra };
}
/** 'node/port' to 'node/port'. */
export function w(from: string, to: string): DecodedWire {
  const [fn_, fp] = from.split('/');
  const [tn, tp] = to.split('/');
  return { from: { node: fn_, port: fp }, to: { node: tn, port: tp } };
}
export const dia = (nodes: DecodedNode[], wires: DecodedWire[], comments?: DecodedDiagram['comments']): DecodedDiagram =>
  ({ nodes, wires, ...(comments ? { comments } : {}) });

export function vi(name: string, objects: DecodedPanelObject[], diagram: DecodedDiagram,
  conn: { in?: string[]; out?: string[] } = {}): DecodedVi {
  return {
    name,
    panel: { objects },
    diagram,
    connector: [
      ...(conn.in ?? []).map((object, index) => ({ object, dir: 'in' as const, index })),
      ...(conn.out ?? []).map((object, index) => ({ object, dir: 'out' as const, index })),
    ],
  };
}

// ---- The suite ----------------------------------------------------------------------

const addTwo = vi('Add Two.vi', [ctl('a', F64, { x: 16, y: 16 }), ctl('b', F64, { x: 16, y: 64 }), ind('sum')],
  dia([term('a', 10, 10), term('b', 10, 60), fn('add', 'Add', [F64, F64], [F64], { x: 120, y: 30 }), term('sum', 220, 30)],
    [w('a/value', 'add/in:0'), w('b/value', 'add/in:1'), w('add/out:0', 'sum/value')],
    [{ x: 100, y: 100, text: 'Adds the two inputs.' }]),
  { in: ['a', 'b'], out: ['sum'] });

const scale = vi('Scale.vi', [ctl('x'), ctl('gain', F64, { value: 2 }), ind('y'), ind('root')],
  dia([term('x'), term('gain'), k('off', F64, 0.25), fn('mul', 'Multiply', [F64, F64], [F64]), fn('add', 'Add', [F64, F64], [F64]),
    fn('sqrt', 'Square Root', [F64], [F64]), term('y'), term('root')],
  [w('x/value', 'mul/in:0'), w('gain/value', 'mul/in:1'), w('mul/out:0', 'add/in:0'), w('off/value', 'add/in:1'),
    w('add/out:0', 'y/value'), w('add/out:0', 'sqrt/in:0'), w('sqrt/out:0', 'root/value')]));

// For loop: N iterations, sum of i in a shift register, i*2 collected by an indexing tunnel.
const forSum = vi('For Sum.vi', [ctl('N', I32, { value: 5 }), ind('total', I32), ind('doubles', list(I32))],
  dia([term('N'), k('zero', I32, 0), {
    id: 'loop', kind: 'structure', structure: 'for', x: 100, y: 20, w: 300, h: 160,
    tunnels: [{ id: 'd', dir: 'out', mode: 'index' }], shifts: [{ id: 's', type: I32 }],
    frames: [{ diagram: dia([k('two', I32, 2), fn('add', 'Add', [I32, I32], [I32]), fn('mul', 'Multiply', [I32, I32], [I32])],
      [w('@frame/shift:s', 'add/in:0'), w('@frame/i', 'add/in:1'), w('add/out:0', '@frame/shift:s'),
        w('@frame/i', 'mul/in:0'), w('two/value', 'mul/in:1'), w('mul/out:0', '@frame/tunnel:d')]) }],
  }, term('total'), term('doubles')],
  [w('N/value', 'loop/count'), w('zero/value', 'loop/shift:s'), w('loop/shift:s', 'total/value'), w('loop/tunnel:d', 'doubles/value')]));

// For loop driven by an indexing input tunnel: x+1 for each element, and the running maximum.
const forIndex = vi('For Index.vi', [ctl('xs', list(F64), { value: [] }), ind('plus1', list(F64)), ind('largest')],
  dia([term('xs'), k('start', F64, -1e9), {
    id: 'loop', kind: 'structure', structure: 'for', tunnels: [{ id: 'x', dir: 'in', mode: 'index' }, { id: 'p', dir: 'out', mode: 'index' }],
    shifts: [{ id: 'm', type: F64 }],
    frames: [{ diagram: dia([fn('inc', 'Increment', [F64], [F64]), fn('mx', 'Max & Min', [F64, F64], [F64, F64])],
      [w('@frame/tunnel:x', 'inc/in:0'), w('inc/out:0', '@frame/tunnel:p'), w('@frame/shift:m', 'mx/in:0'), w('@frame/tunnel:x', 'mx/in:1'),
        w('mx/out:0', '@frame/shift:m')]) }],
  }, term('plus1'), term('largest')],
  [w('xs/value', 'loop/tunnel:x'), w('start/value', 'loop/shift:m'), w('loop/tunnel:p', 'plus1/value'), w('loop/shift:m', 'largest/value')]));

// While loop: counts until i reaches the limit; the last i leaves through a tunnel.
const whileCount = vi('While Count.vi', [ctl('limit', I32, { value: 3 }), ind('iterations', I32), ind('last i', I32)],
  dia([term('limit'), k('zero', I32, 0), {
    id: 'loop', kind: 'structure', structure: 'while', tunnels: [{ id: 'lim', dir: 'in' }, { id: 'li', dir: 'out', mode: 'last' }],
    shifts: [{ id: 'c', type: I32 }],
    frames: [{ diagram: dia([fn('inc', 'Increment', [I32], [I32]), fn('ge', 'Greater Or Equal?', [I32, I32], [BOOL])],
      [w('@frame/shift:c', 'inc/in:0'), w('inc/out:0', '@frame/shift:c'), w('inc/out:0', 'ge/in:0'), w('@frame/tunnel:lim', 'ge/in:1'),
        w('ge/out:0', '@frame/stop'), w('@frame/i', '@frame/tunnel:li')]) }],
  }, term('iterations'), term('last i')],
  [w('limit/value', 'loop/tunnel:lim'), w('zero/value', 'loop/shift:c'), w('loop/shift:c', 'iterations/value'), w('loop/tunnel:li', 'last i/value')]));

// Case on an integer: "0", "1..2" and the default frame.
const caseText = vi('Case Text.vi', [ctl('n', I32), ind('word', STR)],
  dia([term('n'), {
    id: 'cs', kind: 'structure', structure: 'case', tunnels: [{ id: 'o', dir: 'out' }],
    frames: [
      { selector: ['0'], diagram: dia([k('z', STR, 'zero')], [w('z/value', '@frame/tunnel:o')]) },
      { selector: ['1..2'], diagram: dia([k('f', STR, 'few')], [w('f/value', '@frame/tunnel:o')]) },
      { isDefault: true, diagram: dia([k('m', STR, 'many')], [w('m/value', '@frame/tunnel:o')]) },
    ],
  }, term('word')],
  [w('n/value', 'cs/select'), w('cs/tunnel:o', 'word/value')]));

// Case on a boolean, with an output tunnel that uses its default in the false frame.
const caseBool = vi('Case Bool.vi', [ctl('on', BOOL, { value: true }), ctl('v'), ind('out')],
  dia([term('on'), term('v'), {
    id: 'cs', kind: 'structure', structure: 'case', tunnels: [{ id: 'v', dir: 'in' }, { id: 'o', dir: 'out', useDefault: true }],
    frames: [
      { selector: ['true'], diagram: dia([fn('neg', 'Negate', [F64], [F64])], [w('@frame/tunnel:v', 'neg/in:0'), w('neg/out:0', '@frame/tunnel:o')]) },
      { selector: ['false'], diagram: dia([], []) },
    ],
  }, term('out')],
  [w('on/value', 'cs/select'), w('v/value', 'cs/tunnel:v'), w('cs/tunnel:o', 'out/value')]));

// Sequence: frame 0 doubles the input into a sequence local, frame 1 adds one.
const sequence = vi('Sequence.vi', [ctl('x'), ind('y')],
  dia([term('x'), {
    id: 'seq', kind: 'structure', structure: 'sequence', tunnels: [{ id: 'x', dir: 'in' }, { id: 'loc', dir: 'out' }, { id: 'y', dir: 'out' }],
    frames: [
      { diagram: dia([k('two', F64, 2), fn('mul', 'Multiply', [F64, F64], [F64])],
        [w('@frame/tunnel:x', 'mul/in:0'), w('two/value', 'mul/in:1'), w('mul/out:0', '@frame/tunnel:loc')]) },
      { diagram: dia([fn('inc', 'Increment', [F64], [F64])], [w('@frame/tunnel:loc', 'inc/in:0'), w('inc/out:0', '@frame/tunnel:y')]) },
    ],
  }, term('y')],
  [w('x/value', 'seq/tunnel:x'), w('seq/tunnel:y', 'y/value')]));

const strings = vi('Strings.vi', [ctl('first', STR), ctl('last', STR), ind('greeting', STR), ind('length', I32), ind('shout', STR)],
  dia([term('first'), term('last'), k('sp', STR, ' '), fn('cat', 'Concatenate Strings', [STR, STR, STR], [STR]),
    fn('len', 'String Length', [STR], [I32]), fn('up', 'To Upper Case', [STR], [STR]), term('greeting'), term('length'), term('shout')],
  [w('first/value', 'cat/in:0'), w('sp/value', 'cat/in:1'), w('last/value', 'cat/in:2'), w('cat/out:0', 'greeting/value'),
    w('cat/out:0', 'len/in:0'), w('len/out:0', 'length/value'), w('cat/out:0', 'up/in:0'), w('up/out:0', 'shout/value')]));

const arrays = vi('Arrays.vi', [ctl('a'), ctl('b'), ctl('c'), ind('values', list(F64)), ind('max'), ind('max at', I32), ind('sum'), ind('count', I32), ind('second')],
  dia([term('a'), term('b'), term('c'), k('one', I32, 1),
    fn('build', 'Build Array', [F64, F64, F64], [list(F64)]),
    fn('mm', 'Array Max & Min', [list(F64)], [F64, I32, F64, I32]),
    fn('total', 'Add Array Elements', [list(F64)], [F64]),
    fn('size', 'Array Size', [list(F64)], [I32]),
    fn('idx', 'Index Array', [list(F64), I32], [F64]),
    term('values'), term('max'), term('max at'), term('sum'), term('count'), term('second')],
  [w('a/value', 'build/in:0'), w('b/value', 'build/in:1'), w('c/value', 'build/in:2'), w('build/out:0', 'values/value'),
    w('build/out:0', 'mm/in:0'), w('mm/out:0', 'max/value'), w('mm/out:1', 'max at/value'),
    w('build/out:0', 'total/in:0'), w('total/out:0', 'sum/value'), w('build/out:0', 'size/in:0'), w('size/out:0', 'count/value'),
    w('build/out:0', 'idx/in:0'), w('one/value', 'idx/in:1'), w('idx/out:0', 'second/value')]));

const POINT: DataType = { k: 'record', fields: [{ name: 'x', type: F64 }, { name: 'y', type: F64 }] };
const records = vi('Records.vi', [ctl('px'), ctl('py'), ind('point', POINT), ind('y out')],
  dia([term('px'), term('py'),
    fn('bun', 'Bundle By Name', [['input cluster', POINT], ['x', F64], ['y', F64]], [POINT]),
    fn('unb', 'Unbundle By Name', [POINT], [['y', F64]]),
    term('point'), term('y out')],
  [w('px/value', 'bun/in:1'), w('py/value', 'bun/in:2'), w('bun/out:0', 'point/value'), w('bun/out:0', 'unb/in:0'), w('unb/out:0', 'y out/value')]));

const errors = vi('Errors.vi', [ind('error out', ERR)],
  dia([k('e0', ERR, { status: false, code: 0, source: '' }), k('e1', ERR, { status: true, code: 7, source: 'first' }),
    k('e2', ERR, { status: true, code: 9, source: 'second' }), fn('merge', 'Merge Errors.vi', [ERR, ERR, ERR], [ERR]), term('error out')],
  [w('e0/value', 'merge/in:0'), w('e1/value', 'merge/in:1'), w('e2/value', 'merge/in:2'), w('merge/out:0', 'error out/value')]));

// Match Pattern's expression is a constant, so it moves into the node's pattern setting.
const match = vi('Match.vi', [ctl('text', STR), ind('before', STR), ind('found', STR)],
  dia([term('text'), k('re', STR, '[0-9]+'), fn('m', 'Match Pattern', [STR, STR, I32], [STR, STR, STR, I32]), term('before'), term('found')],
  [w('text/value', 'm/in:0'), w('re/value', 'm/in:1'), w('m/out:0', 'before/value'), w('m/out:1', 'found/value')]));

const compare = vi('Compare.vi', [ctl('x'), ind('clamped'), ind('inside', BOOL), ind('picked')],
  dia([term('x'), k('lo', F64, 0), k('hi', F64, 10), k('big', F64, 100), k('small', F64, -100),
    fn('rng', 'In Range And Coerce', [F64, F64, F64], [F64, BOOL]), fn('sel', 'Select', [F64, BOOL, F64], [F64]),
    term('clamped'), term('inside'), term('picked')],
  [w('hi/value', 'rng/in:0'), w('x/value', 'rng/in:1'), w('lo/value', 'rng/in:2'), w('rng/out:0', 'clamped/value'),
    w('rng/out:1', 'inside/value'), w('big/value', 'sel/in:0'), w('rng/out:1', 'sel/in:1'), w('small/value', 'sel/in:2'), w('sel/out:0', 'picked/value')]));

const trig = vi('Trig.vi', [ctl('angle'), ind('s'), ind('c'), ind('back')],
  dia([term('angle'), fn('sin', 'Sine', [F64], [F64]), fn('cos', 'Cosine', [F64], [F64]), fn('at2', 'Inverse Tangent (2 Input)', [F64, F64], [F64]),
    term('s'), term('c'), term('back')],
  [w('angle/value', 'sin/in:0'), w('angle/value', 'cos/in:0'), w('sin/out:0', 's/value'), w('cos/out:0', 'c/value'),
    w('sin/out:0', 'at2/in:0'), w('cos/out:0', 'at2/in:1'), w('at2/out:0', 'back/value')]));

// A subVI call: Square.vi is the user's own VI, so it becomes a subprogram.
const square = vi('Square.vi', [ctl('in'), ind('out')],
  dia([term('in'), fn('m', 'Multiply', [F64, F64], [F64]), term('out')], [w('in/value', 'm/in:0'), w('in/value', 'm/in:1'), w('m/out:0', 'out/value')]),
  { in: ['in'], out: ['out'] });
const sumSquares = vi('Sum Squares.vi', [ctl('p'), ctl('q'), ind('r')],
  dia([term('p'), term('q'), subvi('s1', 'Square.vi', [F64], [F64]), subvi('s2', 'Square.vi', [F64], [F64]), fn('add', 'Add', [F64, F64], [F64]), term('r')],
  [w('p/value', 's1/in:0'), w('q/value', 's2/in:0'), w('s1/out:0', 'add/in:0'), w('s2/out:0', 'add/in:1'), w('add/out:0', 'r/value')]));

// A library call mapped by name, with its library path.
const libCall = vi('Lib Mean.vi', [ctl('xs', list(F64)), ind('mean')],
  dia([term('xs'), subvi('avg', 'Mean.vi', [list(F64)], [F64, ERR], { viLibPath: 'Mean.vi' }), term('mean')],
  [w('xs/value', 'avg/in:0'), w('avg/out:0', 'mean/value')]));

// Not translatable: a timing primitive LabFlow has no node for, and an event structure.
const unmapped = vi('Paced Loop.vi', [ctl('period', I32, { value: 100 }), ind('t', I32)],
  dia([term('period'), fn('pace', 'Wait Until Next ms Multiple', [I32], [I32]), term('t')],
  [w('period/value', 'pace/in:0'), w('pace/out:0', 't/value')]));
const events = vi('Events.vi', [ctl('Stop', BOOL, { style: 'button' }), ind('count', I32)],
  dia([k('zero', I32, 0), {
    id: 'ev', kind: 'structure', structure: 'event', tunnels: [{ id: 'c', dir: 'in', type: I32 }, { id: 'n', dir: 'out', type: I32 }],
    frames: [{ events: ['Stop: Value Change'], diagram: dia([], []) }, { events: ['Timeout'], diagram: dia([], []) }],
  }, term('count')],
  [w('zero/value', 'ev/tunnel:c'), w('ev/tunnel:n', 'count/value')]));

export const SYNTHETIC_SUITE: FidelityCase[] = [
  { name: 'add-two', vis: [addTwo], inputs: { a: 2, b: 3.5 }, expected: { sum: 5.5 } },
  { name: 'scale', vis: [scale], inputs: { x: 3, gain: 2 }, expected: { y: 6.25, root: 2.5 } },
  { name: 'for-sum', vis: [forSum], inputs: { N: 5 }, expected: { total: 10, doubles: [0, 2, 4, 6, 8] } },
  { name: 'for-index', vis: [forIndex], inputs: { xs: [1.5, 7, -2] }, expected: { plus1: [2.5, 8, -1], largest: 7 } },
  { name: 'while-count', vis: [whileCount], inputs: { limit: 3 }, expected: { iterations: 3, 'last i': 2 } },
  { name: 'case-text', vis: [caseText], inputs: { n: 2 }, expected: { word: 'few' } },
  { name: 'case-bool', vis: [caseBool], inputs: { on: true, v: 4 }, expected: { out: -4 } },
  { name: 'case-bool-default', vis: [caseBool], inputs: { on: false, v: 4 }, expected: { out: 0 } },
  { name: 'sequence', vis: [sequence], inputs: { x: 5 }, expected: { y: 11 } },
  { name: 'strings', vis: [strings], inputs: { first: 'Ada', last: 'Lovelace' }, expected: { greeting: 'Ada Lovelace', length: 12, shout: 'ADA LOVELACE' } },
  { name: 'arrays', vis: [arrays], inputs: { a: 4, b: 9, c: 1 }, expected: { values: [4, 9, 1], max: 9, 'max at': 1, sum: 14, count: 3, second: 9 } },
  { name: 'records', vis: [records], inputs: { px: 1, py: 2 }, expected: { point: { x: 1, y: 2 }, 'y out': 2 } },
  { name: 'errors', vis: [errors], expected: { 'error out': { status: true, code: 7, source: 'first' } } },
  { name: 'match', vis: [match], inputs: { text: 'abc123def' }, expected: { before: 'abc', found: '123' } },
  { name: 'compare', vis: [compare], inputs: { x: 12 }, expected: { clamped: 10, inside: false, picked: -100 } },
  { name: 'trig', vis: [trig], inputs: { angle: 0.5 }, expected: { s: Math.sin(0.5), c: Math.cos(0.5), back: 0.5 } },
  { name: 'subvi', vis: [sumSquares, square], inputs: { p: 3, q: 4 }, expected: { r: 25 } },
  { name: 'library-call', vis: [libCall], inputs: { xs: [1, 2, 3, 4] }, expected: { mean: 2.5 } },
  { name: 'unmapped-function', vis: [unmapped], knownUnmapped: ['Wait Until Next ms Multiple'] },
  { name: 'event-structure', vis: [events], knownUnmapped: ['Event Structure'] },
];

/** Every decoded VI in the suite, once each. */
export function suiteVis(): DecodedVi[] {
  const seen = new Set<DecodedVi>();
  for (const c of SYNTHETIC_SUITE) for (const v of c.vis) seen.add(v);
  return [...seen];
}

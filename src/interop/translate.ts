// The VI translator: a decoded VI (src/interop/decoded.ts) to a LabFlow program.
// - Panel objects become panel items with their position, size, label, default value and the nearest control kind.
//   Colours and fonts are not carried over; LabFlow's tokens apply.
// - Functions map through the function map. Calls to the user's own VIs become `sub` when resolveSubVi
//   finds them; library calls map by name. Anything else becomes an interop.unmapped placeholder plus a warning.
// - For, While, Case (every frame, the default frame), Sequence and Event structures carry over with tunnels,
//   indexing modes, shift registers and positions. LabFlow has no event structure yet, so an event structure becomes
//   a placeholder that keeps its frames and event list.
// - Diagram comments become notes. The icon becomes a text icon with the VI name; the connector pane becomes the
//   connector order.
//
// LabVIEW is a trademark of National Instruments.
import { newProgram } from '../shared/model/schema';
import { FRAME_IN, FRAME_OUT, type ControlKind, type Diagram, type DiagramNode, type PanelItem, type ProgramDoc, type Wire } from '../shared/model/types';
import { defaultValue, typeLabel, type DataType } from '../shared/types/datatype';
import { UNMAPPED_KIND, type UnmappedConfig } from '../engine/nodes/interop';
import { decodeViFile, DECODED_FRAME, type DecodedDiagram, type DecodedFunction, type DecodedNode, type DecodedPanelObject,
  type DecodedStructure, type DecodedSubVi, type DecodedTerm, type DecodedVi } from './decoded';
import type { InteropProfile } from './format';
import { entryConfig, typeKey, type Fidelity, type FunctionMap, type MapEntry } from './function-map';
import { layoutDiagram, layoutPanel, PANEL_SIZES } from './layout';

export interface TranslateContext {
  /** The calling program's path to the subVI's .lfp (relative to the caller's folder), or null when not found. */
  /** `call` is the decoded call, for its link path (DecodedSubVi.linkPath) when the file records one. */
  resolveSubVi(name: string, call?: DecodedSubVi): string | null;
  map: FunctionMap;
  /** Connector item ids of a resolved subprogram, so its wires can be mapped. */
  connectorOf?(path: string): { inputs: string[]; outputs: string[] } | undefined;
}

export interface TranslateReport {
  mapped: number;
  unmapped: { name: string; count: number }[];
  warnings: string[];
  fidelity: Fidelity;
}
export interface TranslateResult { program: ProgramDoc; report: TranslateReport }

const VOID: DataType = { k: 'void' };
const RANK: Record<Fidelity, number> = { exact: 0, close: 1, partial: 2 };

/** Ids that are safe in LabFlow port names and file references. */
export function safeId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '_') || 'x';
}

/** Panel item ids for every panel object, stable for a given decoded VI. */
export function itemIds(vi: DecodedVi): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const o of vi.panel.objects) {
    const base = safeId(o.id);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
    used.add(id);
    out.set(o.id, id);
  }
  return out;
}

/** The connector order of the translated program, in panel item ids. */
export function connectorIds(vi: DecodedVi): { inputs: string[]; outputs: string[] } {
  const ids = itemIds(vi);
  const side = (dir: 'in' | 'out') => vi.connector.filter((c) => c.dir === dir && ids.has(c.object))
    .sort((a, b) => a.index - b.index).map((c) => ids.get(c.object)!);
  return { inputs: side('in'), outputs: side('out') };
}

/** The program name: the VI file name without its extension or owning library. */
export function programName(viName: string): string {
  return (viName.split(':').pop() ?? viName).replace(/\.(vi|vim|ctl)$/i, '');
}

// ---- Panel ----------------------------------------------------------------------

const STYLE_KINDS: Record<string, ControlKind> = {
  numeric: 'numeric', slider: 'slider', knob: 'slider', dial: 'slider', gauge: 'gauge', meter: 'gauge', tank: 'gauge',
  thermometer: 'gauge', switch: 'toggle', button: 'button', led: 'led', string: 'text', 'string-multiline': 'textArea',
  path: 'path', resource: 'resource', enum: 'enum', ring: 'enum', listbox: 'table', table: 'table', array: 'array',
  cluster: 'record', chart: 'chart', graph: 'graph', xygraph: 'xyGraph', error: 'errorBox', picture: 'image',
  decoration: 'label',
};

function kindForType(t: DataType, role: 'control' | 'indicator'): ControlKind {
  switch (t.k) {
    case 'bool': return role === 'control' ? 'toggle' : 'led';
    case 'string': return 'text';
    case 'path': return 'path';
    case 'enum': return 'enum';
    case 'array': return 'array';
    case 'record': return 'record';
    case 'error': return 'errorBox';
    case 'waveform': return 'graph';
    case 'image': return 'image';
    case 'session': return 'resource';
    default: return 'numeric';
  }
}

function controlKind(o: DecodedPanelObject, warn: (m: string) => void): ControlKind {
  let kind = STYLE_KINDS[o.style];
  if (!kind) {
    kind = kindForType(o.type, o.role);
    warn(`Panel item "${o.label}": the "${o.style}" look has no LabFlow match; it shows as ${kind}.`);
  }
  // A ring holds a number, and a LabFlow choice control holds a choice: keep the number.
  if (kind === 'enum' && o.type.k !== 'enum') {
    warn(`Panel item "${o.label}": a ring of numbers shows as a numeric control; its item names are kept in its settings.`);
    kind = 'numeric';
  }
  if (o.type.k === 'error') kind = 'errorBox';
  if (kind === 'led' && o.role === 'control') kind = 'toggle';
  return kind;
}

function panelItem(o: DecodedPanelObject, id: string, warn: (m: string) => void): PanelItem {
  const kind = controlKind(o, warn);
  const size = PANEL_SIZES[kind];
  const props: Record<string, unknown> = {};
  if (o.items) props.items = [...o.items];
  else if (o.type.k === 'enum') props.items = [...o.type.items];
  if (o.min !== undefined) props.min = o.min;
  if (o.max !== undefined) props.max = o.max;
  if (kind === 'button') props.mechanical = 'latch';
  if (kind === 'toggle') props.mechanical = 'switch';
  if (kind === 'led') props.onToken = 'ok';
  if (kind === 'chart') props.history = 1024;
  if (o.typedef) props.typedef = o.typedef;
  return {
    id, kind, role: o.role, label: o.label, showLabel: o.showLabel ?? kind !== 'label',
    x: o.x, y: o.y, w: o.w ?? size.w, h: o.h ?? size.h, type: o.type,
    // A type LabFlow has no value for (a class refnum read from a real file is void) stores null, never undefined.
    value: (o.value === undefined ? defaultValue(o.type) : o.value) ?? null, props,
  };
}

// ---- Diagram ----------------------------------------------------------------------

type PortTable = Map<string, string | null>;
interface Built {
  node: DiagramNode; ports: PortTable; configFrom?: Map<string, string>; isConst?: boolean; label: string;
  /** Terminals that connect to a helper node instead of `node` (an error merge). */
  remote?: Map<string, { node: string; port: string }>;
  /** Helper nodes and wires that go with `node`. */
  extra?: { nodes: DiagramNode[]; wires: Wire[] };
  /** Outputs that repeat an input: decoded output port to the decoded input port it repeats. */
  pass?: Map<string, string>;
  /** Decoded terminals whose wires are dropped on purpose (type only inputs). */
  quiet?: Set<string>;
}

class Translator {
  warnings: string[] = [];
  unmapped = new Map<string, number>();
  mapped = 0;
  worst: Fidelity = 'exact';
  placed = new Set<string>();
  private used = new Set<string>();
  private wireSeq = 0;
  private items: Map<string, string>;

  constructor(private vi: DecodedVi, private ctx: TranslateContext) {
    this.items = itemIds(vi);
  }

  warn = (m: string): void => {
    if (!this.warnings.includes(m)) this.warnings.push(m);
  };

  lower(f: Fidelity): void {
    if (RANK[f] > RANK[this.worst]) this.worst = f;
  }

  private nodeId(raw: string): string {
    const base = safeId(raw);
    let id = base === FRAME_IN || base === FRAME_OUT ? `n${base}` : base;
    for (let n = 2; this.used.has(id); n++) id = `${base}_${n}`;
    this.used.add(id);
    return id;
  }

  private shell(n: DecodedNode, kind: string, config: Record<string, unknown>): DiagramNode {
    const node: DiagramNode = { id: this.nodeId(n.id), kind, x: n.x ?? 0, y: n.y ?? 0, config };
    if (n.x !== undefined && n.y !== undefined) this.placed.add(node.id);
    if (n.w !== undefined) node.w = n.w;
    if (n.h !== undefined) node.h = n.h;
    if (n.label) node.label = n.label;
    return node;
  }

  /** Decoded input ports with a wire in the diagram being built (`node|port`). */
  private wiredIn = new Set<string>();
  /** Decoded output ports that start a wire in the diagram being built (`node|port`). */
  private wiredOut = new Set<string>();

  diagram(dd: DecodedDiagram, inFrame: boolean): Diagram {
    const d: Diagram = { nodes: [], wires: [], notes: [] };
    const built = new Map<string, Built>();
    const outerWired = this.wiredIn;
    const outerWiredOut = this.wiredOut;
    this.wiredIn = new Set(dd.wires.map((w) => `${w.to.node}|${w.to.port}`));
    this.wiredOut = new Set(dd.wires.map((w) => `${w.from.node}|${w.from.port}`));
    for (const n of dd.nodes) {
      if (built.has(n.id)) {
        this.warn(`Two nodes share the id "${n.id}"; wires to it go to the last one.`);
        this.lower('partial');
      }
      const b = this.node(n);
      built.set(n.id, b);
      d.nodes.push(b.node);
      if (b.extra) {
        d.nodes.push(...b.extra.nodes);
        d.wires.push(...b.extra.wires);
      }
    }
    // An output that repeats an input starts where that input's wire starts.
    const feeds = new Map<string, { node: string; port: string }>();
    for (const w of dd.wires) feeds.set(`${w.to.node}|${w.to.port}`, w.from);
    const source = (from: { node: string; port: string }): { node: string; port: string } | undefined => {
      let f: { node: string; port: string } | undefined = from;
      for (let hops = 0; f && hops < 64; hops++) {
        const inPort = built.get(f.node)?.pass?.get(f.port);
        if (!inPort) return f;
        f = feeds.get(`${f.node}|${inPort}`);
      }
      return f;
    };
    const constUses = new Map<string, number>();
    const constToConfigOnly = new Set<string>();
    for (const w0 of dd.wires) {
      if (built.get(w0.to.node)?.quiet?.has(w0.to.port)) continue;
      const passFrom = source(w0.from);
      const what = `A wire from ${this.describe(built, w0.from.node)} to ${this.describe(built, w0.to.node)}`;
      if (!passFrom) {
        this.warn(`${what} was dropped: it repeats an input that is not wired.`);
        this.lower('partial');
        continue;
      }
      const w = { from: passFrom, to: w0.to };
      const from = this.end(built, w.from, 'from', inFrame);
      const to = this.end(built, w.to, 'to', inFrame);
      // An input that becomes a node setting: take the constant's value.
      const target = built.get(w.to.node);
      const key = target?.configFrom?.get(w.to.port);
      if (key && target) {
        const src = built.get(w.from.node);
        if (src?.isConst) {
          target.node.config[key] = src.node.config['value'];
          constToConfigOnly.add(src.node.id);
        } else {
          this.warn(`${target.label}: the ${key} input must be a constant to carry over; it uses the default setting.`);
          this.lower('partial');
        }
        continue;
      }
      if (typeof from === 'string' || typeof to === 'string') {
        this.warn(`${what} was dropped: ${typeof from === 'string' ? from : to}`);
        this.lower('partial');
        continue;
      }
      const src = built.get(w.from.node);
      if (src?.isConst) constUses.set(src.node.id, (constUses.get(src.node.id) ?? 0) + 1);
      d.wires.push({ id: `w${++this.wireSeq}`, from, to });
    }
    // A constant that only fed settings is no longer needed.
    d.nodes = d.nodes.filter((n) => !(constToConfigOnly.has(n.id) && !constUses.has(n.id)));
    this.wiredIn = outerWired;
    this.wiredOut = outerWiredOut;
    for (const [k, c] of (dd.comments ?? []).entries()) d.notes.push({ id: `note${k + 1}`, x: c.x, y: c.y, text: c.text });
    return d;
  }

  private describe(built: Map<string, Built>, id: string): string {
    if (id === DECODED_FRAME) return 'the frame border';
    return built.get(id)?.label ?? `"${id}"`;
  }

  /** A decoded wire end to a LabFlow port ref, or the reason it cannot be mapped. */
  private end(built: Map<string, Built>, e: { node: string; port: string }, side: 'from' | 'to', inFrame: boolean):
    { node: string; port: string } | string {
    if (e.node === DECODED_FRAME) {
      if (!inFrame) return 'it touches a frame border outside any structure.';
      const m = /^(tunnel|shift):(.+)$/.exec(e.port);
      if (m) return { node: side === 'from' ? FRAME_IN : FRAME_OUT, port: `${m[1] === 'tunnel' ? 'tun' : 'sr'}:${safeId(m[2])}` };
      if (e.port === 'i' && side === 'from') return { node: FRAME_IN, port: 'i' };
      if (e.port === 'stop' && side === 'to') return { node: FRAME_OUT, port: 'stop' };
      if (e.port.startsWith('cond:') && side === 'to') return { node: FRAME_OUT, port: `cond:${safeId(e.port.slice(5))}` };
      return `the frame border has no "${e.port}".`;
    }
    const b = built.get(e.node);
    if (!b) return `there is no node "${e.node}".`;
    const remote = b.remote?.get(e.port);
    if (remote) return remote;
    if (!b.ports.has(e.port)) return `${b.label} has no terminal "${e.port}".`;
    const port = b.ports.get(e.port);
    if (port === null || port === undefined) return `${b.label}: terminal "${e.port}" is not carried over.`;
    return { node: b.node.id, port };
  }

  node(n: DecodedNode): Built {
    switch (n.kind) {
      case 'terminal': {
        const item = this.items.get(n.object);
        const node = this.shell(n, 'terminal', { item: item ?? safeId(n.object) });
        if (!item) this.warn(`A terminal points to panel object "${n.object}", which is not on the panel.`);
        const label = this.vi.panel.objects.find((o) => o.id === n.object)?.label ?? n.object;
        return { node, ports: new Map([['value', 'value']]), label: `"${label}"` };
      }
      case 'constant':
        return { node: this.shell(n, 'const', { type: n.type, value: n.value === undefined ? defaultValue(n.type) : n.value }),
          ports: new Map([['value', 'value']]), isConst: true, label: 'a constant' };
      case 'function':
        return this.call(n, undefined);
      case 'subvi':
        return this.call(n, n.viLibPath ? undefined : this.ctx.resolveSubVi(n.name, n));
      case 'structure':
        return this.structure(n);
    }
  }

  /** A function or subVI call. `path` undefined means "not a user VI": go straight to the map. */
  private call(n: DecodedFunction | DecodedSubVi, path: string | null | undefined): Built {
    if (n.kind === 'subvi' && path) {
      this.mapped++;
      if (n.dynamicDispatch) {
        this.warn(`${n.name}: a dynamic dispatch call runs this class's method until LabFlow classes are merged.`);
        this.lower('partial');
      }
      return this.sub(n, path);
    }
    let entry = this.ctx.map.lookup(n);
    // A library call read by connector slot maps only through an entry's slot table.
    if (entry && n.kind === 'subvi' && n.terms.some((t) => t.slot !== undefined) && !entry.slotPorts) entry = undefined;
    // A mode of the function that the target node does not have (told by a terminal's type).
    if (entry?.skipWhen?.some((c) => n.terms.find((t) => t.dir === c.dir && t.index === c.from)?.type?.k === c.k)) entry = undefined;
    if (entry?.onlyWhen?.some((c) => !c.k.includes(typeKey(n.terms.find((t) => t.dir === c.dir && t.index === c.from)?.type)))) entry = undefined;
    // Bundle into a wired record: every other field keeps its value, so each element sets one field of it in turn.
    if (entry?.shape === 'bundle' && this.wiredIn.has(`${n.id}|in:0`)) {
      const b = this.bundleInto(n);
      if (b) {
        this.mapped++;
        return b;
      }
    }
    // Unbundle of an error that takes out only its status: a Case on the error gives true or false.
    if (entry?.shape === 'unbundle' && n.terms.find((t) => t.dir === 'in' && t.index === 0)?.type?.k === 'error') {
      const b = this.errorStatus(n);
      if (b) {
        this.mapped++;
        return b;
      }
    }
    if (entry) {
      this.mapped++;
      this.lower(entry.fidelity);
      if (entry.fidelity !== 'exact' && entry.notes) this.warn(`${n.name}: ${entry.notes}`);
      return this.mappedNode(n, entry);
    }
    return this.placeholder(n, n.name, n.kind === 'subvi' ? 'subvi' : 'function', n.terms);
  }

  private sub(n: DecodedSubVi, path: string): Built {
    const node = this.shell(n, 'sub', { path });
    const ports: PortTable = new Map();
    const conn = this.ctx.connectorOf?.(path);
    if (!conn) this.warn(`${n.name}: its connector is not known here, so the wires to it were dropped.`);
    for (const t of n.terms) {
      const ids = t.dir === 'in' ? conn?.inputs : conn?.outputs;
      const id = ids?.[t.index];
      ports.set(`${t.dir}:${t.index}`, id ? `${t.dir}:${id}` : null);
    }
    return { node, ports, label: programName(n.name) };
  }

  private mappedNode(n: DecodedFunction | DecodedSubVi, e: MapEntry): Built {
    const ports: PortTable = new Map();
    for (const t of n.terms) ports.set(`${t.dir}:${t.index}`, null);
    const bySlot = !!e.slotPorts && n.terms.some((t) => t.slot !== undefined);
    if (bySlot) {
      for (const p of e.slotPorts!) {
        const t = n.terms.find((x) => x.slot === p.from && x.dir === p.dir);
        if (t) ports.set(`${t.dir}:${t.index}`, p.to);
      }
    } else for (const p of e.ports) ports.set(`${p.dir}:${p.from}`, p.to);
    let growable: DecodedTerm[] = [];
    if (e.variadic) {
      const v = e.variadic;
      growable = n.terms.filter((t) => t.dir === 'in' && t.index >= v.from).sort((a, b) => a.index - b.index);
      growable.forEach((t, k) => ports.set(`in:${t.index}`, `${v.prefix}${k}`));
    }
    const config = entryConfig(e, growable.length);
    const configFrom = new Map<string, string>();
    for (const c of e.configFrom ?? []) {
      configFrom.set(`in:${c.from}`, c.key);
      ports.set(`in:${c.from}`, null);
    }
    if (e.shape === 'bundle') this.bundle(n, config, ports);
    if (e.shape === 'unbundle') this.unbundle(n, config, ports);
    for (const tf of e.typeFrom ?? []) {
      const ty = n.terms.find((t) => t.dir === tf.dir && t.index === tf.from)?.type;
      if (ty && ty.k !== 'void') {
        config.type = ty;
        break;
      }
    }
    const node = this.shell(n, e.target.kind, config);
    if (!node.label && n.name) node.label = programName(n.name);
    const built: Built = { node, ports, configFrom, label: programName(n.name) };
    if (e.typeOnly?.length) built.quiet = new Set(e.typeOnly.map((k) => `in:${k}`));
    if (e.passThrough?.length) built.pass = new Map(e.passThrough.map((p) => [`out:${p.to}`, `in:${p.from}`]));
    if (e.mergeError) {
      const m = e.mergeError;
      const outT = [...ports].find(([k, v]) => k.startsWith('out:') && v === m.port)?.[0];
      if (outT) {
        const merge: DiagramNode = { id: this.nodeId(`${n.id}_errors`), kind: 'err.merge', x: node.x, y: node.y + 40, config: { count: 2 } };
        built.extra = { nodes: [merge], wires: [{ id: `w${++this.wireSeq}`, from: { node: node.id, port: m.port }, to: { node: merge.id, port: 'in1' } }] };
        built.remote = new Map([[`in:${m.from}`, { node: merge.id, port: 'in0' }], [outT, { node: merge.id, port: 'value' }]]);
      }
    }
    return built;
  }

  /**
   * Bundle with a record wired in: a chain of in-place structures, one per element, each setting one field of the
   * record (LabFlow `inplace`, field pairs). The record goes in at the first and comes out of the last; an element's
   * value crosses into its structure on a tunnel. Undefined when the elements cannot be named.
   */
  private bundleInto(n: DecodedFunction | DecodedSubVi): Built | undefined {
    const recType = n.terms.find((t) => t.dir === 'out' && t.index === 0)?.type ?? n.terms.find((t) => t.dir === 'in' && t.index === 0)?.type;
    const recFields = recType?.k === 'record' ? recType.fields : [];
    const elems = n.terms.filter((t) => t.dir === 'in' && t.index >= 1).sort((a, b) => a.index - b.index);
    const names = elems.map((t, k) => t.name ?? recFields[k]?.name);
    if (names.some((x) => !x)) return undefined;
    const label = programName(n.name);
    const remote = new Map<string, { node: string; port: string }>();
    const chain: DiagramNode[] = [];
    const wires: Wire[] = [];
    elems.forEach((t, k) => {
      const frameDiagram: Diagram = { nodes: [], notes: [],
        wires: [{ id: `w${++this.wireSeq}`, from: { node: FRAME_IN, port: 'tun:v' }, to: { node: FRAME_OUT, port: 'pair:p' } }] };
      const node: DiagramNode = { ...this.shell(n, 'inplace', { pairs: [{ id: 'p', kind: 'field', name: names[k] }], tunnels: [{ id: 'v', dir: 'in', mode: 'value' }] }),
        frames: [{ id: 'f0', diagram: frameDiagram }] };
      node.label = `${label} ${names[k]}`;
      if (k > 0) {
        node.x += 40 * k;
        wires.push({ id: `w${++this.wireSeq}`, from: { node: chain[k - 1].id, port: 'pair:p' }, to: { node: node.id, port: 'pair:p' } });
      }
      chain.push(node);
      remote.set(`in:${t.index}`, { node: node.id, port: 'tun:v' });
    });
    const ports: PortTable = new Map(n.terms.map((t) => [`${t.dir}:${t.index}`, null]));
    if (chain.length === 0) {
      // Nothing to set: the record comes out as it went in.
      const node = this.shell(n, 'rec.bundle', { fields: [] });
      return { node, ports, label, pass: new Map([['out:0', 'in:0']]) };
    }
    remote.set('in:0', { node: chain[0].id, port: 'pair:p' });
    remote.set('out:0', { node: chain[chain.length - 1].id, port: 'pair:p' });
    return { node: chain[0], ports, label, remote, extra: { nodes: chain.slice(1), wires } };
  }

  /**
   * Unbundle (By Name) on an error cluster where every element in use is `status`. LabFlow has no node that takes
   * the fields out of an error, but its Case selects on an error directly: the Error frame gives true and the No
   * Error frame false, which is the status. Undefined when another element (code, source) is in use.
   */
  private errorStatus(n: DecodedFunction | DecodedSubVi): Built | undefined {
    const ERR = ['status', 'code', 'source'];
    const outs = n.terms.filter((t) => t.dir === 'out');
    const nameOf = (t: DecodedTerm) => t.name ?? (n.name === 'Unbundle' ? ERR[t.index] : undefined);
    const used = outs.filter((t) => this.wiredOut.has(`${n.id}|out:${t.index}`));
    if (used.some((t) => nameOf(t) !== 'status')) return undefined;
    const frame = (value: boolean, match: string) => {
      const id = this.nodeId(`${n.id}_${value ? 'error' : 'ok'}`);
      return { id: `f${value ? 0 : 1}`, match: [match], diagram: { notes: [],
        nodes: [{ id, kind: 'const', x: 0, y: 0, config: { type: { k: 'bool' }, value } }],
        wires: [{ id: `w${++this.wireSeq}`, from: { node: id, port: 'value' }, to: { node: FRAME_OUT, port: 'tun:status' } }] } };
    };
    const node: DiagramNode = { ...this.shell(n, 'case', { tunnels: [{ id: 'status', dir: 'out', mode: 'value' }] }),
      frames: [frame(true, 'Error'), frame(false, 'No Error')] };
    const label = programName(n.name);
    node.label = `${label} status`;
    const ports: PortTable = new Map(n.terms.map((t) => [`${t.dir}:${t.index}`, null]));
    ports.set('in:0', 'select');
    for (const t of outs) if (nameOf(t) === 'status') ports.set(`out:${t.index}`, 'tun:status');
    return { node, ports, label };
  }

  /** Bundle: one field per element input, named by the terminal or by the output record's fields. */
  private bundle(n: DecodedFunction | DecodedSubVi, config: Record<string, unknown>, ports: PortTable): void {
    const out = n.terms.find((t) => t.dir === 'out');
    const recFields = out?.type?.k === 'record' ? out.type.fields : [];
    const elems = n.terms.filter((t) => t.dir === 'in' && t.index >= 1).sort((a, b) => a.index - b.index);
    const fields = elems.map((t, k) => {
      const name = t.name ?? recFields[k]?.name ?? `field${k + 1}`;
      return { name, type: t.type ?? recFields.find((f) => f.name === name)?.type ?? VOID };
    });
    elems.forEach((t, k) => ports.set(`in:${t.index}`, fields[k].name));
    if (recFields.length > fields.length) {
      this.warn(`${n.name}: the record it builds has only the ${fields.length} field(s) wired here, not all ${recFields.length}.`);
      this.lower('partial');
    }
    config.fields = fields;
  }

  /** Unbundle: one output per element, named by the terminal or by the input record's fields. */
  private unbundle(n: DecodedFunction | DecodedSubVi, config: Record<string, unknown>, ports: PortTable): void {
    const inT = n.terms.find((t) => t.dir === 'in');
    const recFields = inT?.type?.k === 'record' ? inT.type.fields : [];
    const elems = n.terms.filter((t) => t.dir === 'out').sort((a, b) => a.index - b.index);
    const names = elems.map((t, k) => t.name ?? recFields[k]?.name ?? `field${k + 1}`);
    elems.forEach((t, k) => ports.set(`out:${t.index}`, names[k]));
    config.names = names;
    config.fields = recFields.length ? recFields : elems.map((t, k) => ({ name: names[k], type: t.type ?? VOID }));
  }

  private placeholder(n: DecodedNode, name: string, source: UnmappedConfig['source'], terms: DecodedTerm[],
    extra: Partial<UnmappedConfig> = {}): Built {
    this.unmapped.set(name, (this.unmapped.get(name) ?? 0) + 1);
    this.lower('partial');
    const ports: PortTable = new Map();
    const side = (dir: 'in' | 'out') => terms.filter((t) => t.dir === dir).sort((a, b) => a.index - b.index).map((t) => {
      const id = `${dir}${t.index}`;
      ports.set(`${dir}:${t.index}`, id);
      return { id, label: t.name ?? `${dir === 'in' ? 'input' : 'output'} ${t.index + 1}`, type: t.type ?? VOID };
    });
    const config: UnmappedConfig = { name, source, inputs: side('in'), outputs: side('out'), ...extra };
    const node = this.shell(n, UNMAPPED_KIND, config as unknown as Record<string, unknown>);
    node.label = name;
    return { node, ports, label: name };
  }

  private structure(n: DecodedStructure): Built {
    if (n.structure === 'event') return this.event(n);
    const kind = { for: 'loop.for', while: 'loop.while', case: 'case', sequence: 'sequence', disable: 'disable.always' }[n.structure];
    const isLoop = n.structure === 'for' || n.structure === 'while';
    const title = { for: 'For Loop', while: 'While Loop', case: 'Case', sequence: 'Sequence', disable: 'Disable' }[n.structure];
    const tunnels = n.tunnels.map((t) => {
      type Mode = 'value' | 'index' | 'last' | 'concat' | 'conditional';
      let mode: Mode = 'value';
      if (isLoop) {
        if (t.mode === 'index') mode = 'index';
        // Concatenating and conditional tunnels build their output list as LabFlow's do (output tunnels only).
        else if ((t.mode === 'concat' || t.mode === 'conditional') && t.dir === 'out') mode = t.mode;
        else if (t.dir === 'out') mode = 'last';
      }
      const out: { id: string; dir: 'in' | 'out'; mode: Mode; useDefault?: boolean } = { id: safeId(t.id), dir: t.dir, mode };
      if (t.useDefault) out.useDefault = true;
      return out;
    });
    const shifts = (n.shifts ?? []).map((s) => {
      if (!s.type) {
        this.warn(`${title}: shift register ${s.id} has no type in the source; it holds a number.`);
        this.lower('partial');
      }
      return { id: safeId(s.id), type: s.type ?? { k: 'f64' } as DataType };
    });
    const config: Record<string, unknown> = { tunnels, shifts };
    if (n.structure === 'while') config.stopWhen = n.stopWhen ?? 'true';
    if (n.structure === 'for' && n.stopTerminal) {
      config.stopTerminal = true;
      config.stopWhen = n.stopWhen ?? 'true';
    }
    if (!isLoop) delete config.shifts;
    const node = this.shell(n, kind, config);
    node.frames = n.frames.map((f, k) => {
      const frame: NonNullable<DiagramNode['frames']>[number] = { id: `f${k}`, diagram: this.diagram(f.diagram, true) };
      if (n.structure === 'case') {
        if (f.selector?.length) frame.match = [...f.selector];
        if (f.isDefault) frame.isDefault = true;
      }
      if (n.structure === 'disable') {
        frame.config = { enabled: !!f.enabled };
        if (f.enabled) this.defaultsForUnwired(n, frame.diagram);
      }
      return frame;
    });
    const ports: PortTable = new Map();
    if (n.structure === 'for') ports.set('count', 'count');
    if (n.structure === 'case') ports.set('select', 'select');
    for (const t of n.tunnels) ports.set(`tunnel:${t.id}`, `tun:${safeId(t.id)}`);
    for (const s of n.shifts ?? []) ports.set(`shift:${s.id}`, `sr:${safeId(s.id)}`);
    return { node, ports, label: title };
  }

  /**
   * A disable structure's out tunnel that the active frame leaves unwired gives its type's default value (use default
   * if unwired). LabFlow's disable structure wants a wire, so a constant of that default feeds it inside the frame.
   */
  private defaultsForUnwired(n: DecodedStructure, d: Diagram): void {
    for (const t of n.tunnels) {
      if (t.dir !== 'out' || !t.useDefault || !t.type || t.type.k === 'void') continue;
      const port = `tun:${safeId(t.id)}`;
      if (d.wires.some((w) => w.to.node === FRAME_OUT && w.to.port === port)) continue;
      const id = this.nodeId(`${n.id}_${t.id}_default`);
      d.nodes.push({ id, kind: 'const', x: 0, y: 0, config: { type: t.type, value: defaultValue(t.type) } });
      d.wires.push({ id: `w${++this.wireSeq}`, from: { node: id, port: 'value' }, to: { node: FRAME_OUT, port } });
    }
  }

  /** LabFlow has no event structure yet: keep its frames and events on a placeholder. */
  private event(n: DecodedStructure): Built {
    this.warn('Event Structure: LabFlow has no event structure yet. Its frames and events are kept on a placeholder.');
    const terms: DecodedTerm[] = [];
    const b = this.placeholder(n, 'Event Structure', 'structure', terms, { events: n.frames.map((f) => [...(f.events ?? [])]) });
    const cfg = b.node.config as unknown as UnmappedConfig;
    for (const t of n.tunnels) {
      const id = `tun:${safeId(t.id)}`;
      (t.dir === 'in' ? cfg.inputs : cfg.outputs).push({ id, label: `tunnel ${t.id}`, type: t.type ?? VOID });
      b.ports.set(`tunnel:${t.id}`, id);
    }
    b.node.frames = n.frames.map((f, k) => ({ id: `f${k}`, diagram: this.diagram(f.diagram, true) }));
    return b;
  }
}

/** Translates a decoded VI into a LabFlow program. */
export function translateDecoded(vi: DecodedVi, ctx: TranslateContext): TranslateResult {
  const t = new Translator(vi, ctx);
  for (const w of vi.warnings ?? []) t.warn(w);
  const doc = newProgram(programName(vi.name));
  doc.description = vi.description ?? '';
  const ids = itemIds(vi);
  doc.panel.items = vi.panel.objects.map((o) => panelItem(o, ids.get(o.id)!, t.warn));
  const size = layoutPanel(doc.panel.items, vi.panel);
  doc.panel.width = size.width;
  doc.panel.height = size.height;
  doc.diagram = t.diagram(vi.diagram, false);
  layoutDiagram(doc.diagram, t.placed);
  doc.connector = connectorIds(vi);
  doc.icon = { text: programName(vi.name).slice(0, 16), glyph: 'none' };
  for (const o of vi.panel.objects) {
    if (o.type.k === 'void') t.warn(`Panel item "${o.label}" has a type LabFlow cannot read; it holds ${typeLabel(o.type)}.`);
  }
  if (t.warnings.length && t.worst === 'exact') t.lower('close');
  const unmapped = [...t.unmapped].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { program: doc, report: { mapped: t.mapped, unmapped, warnings: t.warnings, fidelity: t.worst } };
}

/** Translates the bytes of a .vi. Needs a filled format profile; with the empty one it refuses with a plain message. */
export function translateVi(bytes: Uint8Array, ctx: TranslateContext & { profile?: InteropProfile }): TranslateResult {
  const warnings: string[] = [];
  const vi = decodeViFile(bytes, { profile: ctx.profile, warnings });
  const r = translateDecoded(vi, ctx);
  for (const w of warnings) if (!r.report.warnings.includes(w)) r.report.warnings.push(w);
  return r;
}

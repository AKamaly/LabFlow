// What a run can reach outside the engine (final review C1, C2, C3): real instruments, PLCs, the bridge, network
// peers, native code on this Mac and database writes. It reads the programs the compile loaded, node by node, and
// follows each instrument open's resource input back to where the text comes from. It fails closed: a resource it
// cannot trace to a constant, a root control or a project alias counts as a real instrument, and a node kind it does
// not know counts as real too. The headless test runner decides from this function.
import { FRAME_IN, FRAME_OUT, type Diagram, type DiagramNode, type ProgramDoc } from '../shared/model/types';
import { dirOf, execGraph, resolvePath, type ExecFrame } from './exec';
import { baseName } from '../shared/model/paths';
import type { ExecGraph } from './contracts';
import { NATIVE_NODE_KINDS } from './native/policy';
import type { NodeRegistry } from './registry';
import { structureKindIds } from './structures/kinds';

/** Node kinds that run foreign code on this computer (engine/native/policy.ts). */
export const NATIVE_KINDS: readonly string[] = NATIVE_NODE_KINDS;
/** Node kinds that write to a database. */
export const DB_WRITE_KINDS: readonly string[] = ['db.exec', 'db.insert', 'db.commit'];
/** Kinds that talk to the network (TCP streams, web requests). net.* only when it names another server. */
const NETWORK_KINDS = new Set(['stream.open', 'http.get', 'http.post', 'http.put', 'http.delete']);
/** Instrument kinds that only list what is attached; they open nothing. */
const DISCOVERY_KINDS = new Set(['instr.find']);
/** Kinds the compiler builds that are not in the node registry. */
const BUILT_IN = new Set(['const', 'terminal', 'sub', 'loop.for', 'loop.while', 'case', 'sequence', 'event']);

/** What a native or .NET node calls, as a card names it: /full/lib/path.dylib:symbol, or .NET assembly:Type.member. */
export function nativeTarget(kind: string, c: Record<string, unknown>): string {
  if (kind === 'py.call') return 'a Python function';
  if (kind === 'native.call') return `${String(c['lib'] ?? '') || 'a library'}:${String(c['symbol'] ?? '') || '?'}`;
  const member = String(c['method'] ?? c['property'] ?? (kind === 'dotnet.new' ? 'new' : ''));
  return `.NET ${String(c['assembly'] ?? '') || 'base library'}:${String(c['type'] ?? '') || '?'}${member ? `.${member}` : ''}`;
}

export const CHOSEN_WHILE_RUNNING = 'an instrument chosen while it runs';

export interface Reach {
  /** Instruments, PLCs, the bridge and network peers a run opens: things outside the engine that may move. */
  real: string[];
  /** Simulated instruments (SIM::...) and pack SIM devices. */
  simulated: string[];
  /** Native or .NET calls on this computer, as library:symbol (or assembly:type.member). */
  native: string[];
  /** Databases written to (connection text without the password, or "a database"). */
  databases: string[];
}

export interface ReachInput {
  /** The root program's path (its key in docs). */
  root: string;
  /** Every program the run loads, by path. */
  docs: Record<string, ProgramDoc>;
  registry: NodeRegistry;
  /** Project instrument aliases: alias to resource. Matched without case. */
  aliases?: Record<string, string>;
  /** The compiled graph, when the compile succeeded: programs whose source is not here (packed libraries) are read from it. */
  graph?: ExecGraph;
}

type Vals = { values: string[]; unknown: boolean; unwired: boolean };
const UNKNOWN: Vals = { values: [], unknown: true, unwired: false };
const merge = (xs: Vals[]): Vals => ({ values: [...new Set(xs.flatMap((x) => x.values))], unknown: xs.some((x) => x.unknown), unwired: xs.length > 0 && xs.every((x) => x.unwired) });

interface FrameInfo { owner: DiagramNode; parent: Diagram }

const SIM = /^SIM::/i;

/** The connection text a database is named by, without a password. */
function redact(s: string): string {
  return s.replace(/:\/\/[^@/]*@/, '://');
}

export function reachOf(input: ReachInput): Reach {
  const { root, docs, registry } = input;
  const aliases = new Map(Object.entries(input.aliases ?? {}).map(([k, v]) => [k.trim().toLowerCase(), v]));
  const real = new Set<string>();
  const simulated = new Set<string>();
  const native = new Set<string>();
  const databases = new Set<string>();
  const structureKinds = new Set(structureKindIds());
  const frames = new Map<Diagram, FrameInfo>();
  const index = (d: Diagram) => {
    for (const n of d.nodes) for (const f of n.frames ?? []) {
      frames.set(f.diagram, { owner: n, parent: d });
      index(f.diagram);
    }
  };
  const withDiagram = Object.entries(docs).filter(([, d]) => d && d.diagram);
  for (const [, d] of withDiagram) index(d.diagram);
  const alias = (s: string) => {
    const t = s.trim();
    return (aliases.get(t.toLowerCase()) ?? t).trim();
  };

  // ---- following a value back to where it comes from ----
  const into = (p: string, d: Diagram, node: string, port: string, depth: number): Vals => {
    if (depth > 40) return UNKNOWN;
    const ws = d.wires.filter((w) => w.to.node === node && w.to.port === port);
    if (!ws.length) return { values: [], unknown: false, unwired: true };
    return merge(ws.map((w) => outOf(p, d, w.from.node, w.from.port, depth + 1)));
  };
  const outOf = (p: string, d: Diagram, nodeId: string, port: string, depth: number): Vals => {
    if (depth > 40) return UNKNOWN;
    if (nodeId === FRAME_IN) {
      const info = frames.get(d);
      if (!info || !/^(tun|sr):/.test(port)) return UNKNOWN;
      const parts = [into(p, info.parent, info.owner.id, port, depth + 1)];
      if (port.startsWith('sr:')) for (const f of info.owner.frames ?? []) parts.push(into(p, f.diagram, FRAME_OUT, port, depth + 1));
      return { ...merge(parts), unwired: false };
    }
    const n = d.nodes.find((x) => x.id === nodeId);
    if (!n) return UNKNOWN;
    if (n.kind === 'const') {
      const v = n.config['value'];
      return typeof v === 'string' ? { values: [alias(v)], unknown: false, unwired: false } : UNKNOWN;
    }
    if (n.kind === 'terminal') return fromControl(p, String(n.config['item'] ?? ''), depth + 1);
    if (n.frames?.length && /^(tun|sr):/.test(port)) {
      const parts = n.frames.map((f) => into(p, f.diagram, FRAME_OUT, port, depth + 1));
      if (port.startsWith('sr:')) parts.push(into(p, d, n.id, port, depth + 1));
      const m = merge(parts);
      return m.unwired ? UNKNOWN : { ...m, unwired: false };
    }
    return UNKNOWN;
  };
  const fromControl = (p: string, itemId: string, depth: number): Vals => {
    const doc = docs[p];
    const item = doc?.panel?.items.find((i) => i.id === itemId);
    if (!item || item.role !== 'control') return UNKNOWN;
    const own: Vals = typeof item.value === 'string' ? { values: [alias(item.value)], unknown: false, unwired: false } : UNKNOWN;
    if (p === root) return own;
    // A subprogram's control takes what each caller wires into it, or its own value when a caller leaves it unwired.
    const parts: Vals[] = [];
    for (const [q, qd] of withDiagram) {
      const walk = (d: Diagram) => {
        for (const n of d.nodes) {
          if (n.kind === 'sub' && typeof n.config['path'] === 'string' && resolvePath(dirOf(q), n.config['path']) === p) {
            const v = into(q, d, n.id, `in:${itemId}`, depth + 1);
            parts.push(v.unwired ? own : v);
          }
          for (const f of n.frames ?? []) walk(f.diagram);
        }
      };
      walk(qd.diagram);
    }
    // Called some other way (a method, a job, a polymorphic instance): LabFlow cannot follow it here.
    if (!parts.length) return UNKNOWN;
    return { ...merge(parts), unwired: false };
  };

  // ---- the nodes ----
  const packOpens = new Set<string>();
  const dbWriters = new Set<string>();
  const packUses: { pack: string; title: string }[] = [];
  const resourceOf = (p: string, d: Diagram, n: DiagramNode, port: string): Vals => {
    const v = into(p, d, n.id, port, 0);
    if (!v.unwired) return v;
    const c = n.config[port];
    return typeof c === 'string' && c.trim() ? { values: [alias(c)], unknown: false, unwired: false } : v;
  };
  const visitNode = (p: string, d: Diagram, n: DiagramNode) => {
    const kind = n.kind;
    if (kind === 'instr.open') {
      const v = resourceOf(p, d, n, 'resource');
      if (v.unknown) real.add(CHOSEN_WHILE_RUNNING);
      for (const r of v.values) (SIM.test(r) ? simulated : real).add(r);
      return;
    }
    if (kind === 'mb.open') {
      const v = resourceOf(p, d, n, 'resource');
      if (v.unknown || (!v.values.length && !v.unwired)) real.add('a Modbus device chosen while it runs');
      for (const r of v.values) real.add(r);
      return;
    }
    if (kind === 'lv.call') {
      const host = typeof n.config['host'] === 'string' ? n.config['host'].trim() : '';
      real.add(host ? (/^LVBRIDGE::/i.test(host) ? host : `LVBRIDGE::${host}`) : 'a LabVIEW bridge');
      return;
    }
    const pack = /^([\w-]+)\/open$/.exec(kind);
    if (pack) {
      packOpens.add(pack[1]);
      const v = resourceOf(p, d, n, 'device');
      if (v.unknown) real.add(`${pack[1]} device chosen while it runs`);
      else if (v.unwired && !v.values.length) real.add(`${pack[1]} device (first found)`);
      for (const r of v.values) (/^sim$/i.test(r.trim()) ? simulated.add(`SIM::${pack[1]}`) : real.add(`${pack[1]} device ${r}`));
      return;
    }
    if (NATIVE_KINDS.includes(kind)) {
      native.add(nativeTarget(kind, n.config));
      return;
    }
    if (DB_WRITE_KINDS.includes(kind)) {
      dbWriters.add(p);
      return;
    }
    if (NETWORK_KINDS.has(kind)) {
      if (kind === 'stream.open') {
        const listen = n.config['listen'] === true;
        const host = String(n.config['host'] ?? '127.0.0.1');
        real.add(listen ? `a network stream listening on port ${String(n.config['port'] ?? 0)}` : `a network stream to ${host}:${String(n.config['port'] ?? 0)}`);
      } else {
        const v = resourceOf(p, d, n, 'url');
        if (v.unknown) real.add('a web address chosen while it runs');
        for (const u of v.values) real.add(u);
      }
      return;
    }
    if (kind === 'net.publish' || kind === 'net.subscribe') {
      const url = String(n.config['url'] ?? '').trim();
      if (url) real.add(url);
      return;
    }
    if (BUILT_IN.has(kind) || structureKinds.has(kind)) return;
    const def = registry.get(kind);
    if (!def) {
      real.add(`a ${kind || 'nameless'} node LabFlow could not check`);
      return;
    }
    if (def.effects !== 'instrument' || DISCOVERY_KINDS.has(kind)) return;
    // An instrument node that takes a session follows the open that made it; a pack's follows its pack's open.
    const slash = kind.indexOf('/');
    if (slash > 0) {
      packUses.push({ pack: kind.slice(0, slash), title: def.title });
      return;
    }
    if (kind.startsWith('instr.') || kind.startsWith('mb.') || /^(dmm|psu|scope|fgen|eload)\./.test(kind)) return;
    real.add(`a ${def.title} node`);
  };
  const walk = (p: string, d: Diagram) => {
    for (const n of d.nodes) {
      visitNode(p, d, n);
      for (const f of n.frames ?? []) walk(p, f.diagram);
    }
  };
  for (const [p, d] of withDiagram) walk(p, d.diagram);
  for (const u of packUses) if (!packOpens.has(u.pack)) real.add(`a ${u.pack} device (${u.title})`);

  // Databases: the connection text when a writing program names one, else "a database".
  for (const p of dbWriters) {
    const conns: string[] = [];
    const scan = (d: Diagram) => {
      for (const n of d.nodes) {
        if (n.kind === 'const' && typeof n.config['value'] === 'string' && /^(sqlite|postgres(ql)?):/i.test(n.config['value'])) conns.push(n.config['value']);
        if (n.kind === 'db.open' && typeof n.config['connection'] === 'string' && n.config['connection']) conns.push(n.config['connection']);
        for (const f of n.frames ?? []) scan(f.diagram);
      }
    };
    scan(docs[p].diagram);
    if (conns.length) for (const c of conns) databases.add(redact(c));
    else databases.add('a database');
  }

  // Programs the compile read with no source here (a packed library without its sources): their compiled nodes.
  if (input.graph) {
    for (const [p, prog] of execGraph(input.graph).programs) {
      const d = docs[p];
      if (d && d.diagram && d.diagram.nodes.length) continue;
      const name = prog.doc?.name || baseName(p) || p;
      const walkExec = (f: ExecFrame) => {
        for (const n of f.nodes) {
          if (NATIVE_KINDS.includes(n.kind)) native.add(`${nativeTarget(n.kind, (n.config ?? {}) as Record<string, unknown>)} (${name})`);
          else if (DB_WRITE_KINDS.includes(n.kind)) databases.add(`a database (${name})`);
          else if (n.kind === 'lv.call' || NETWORK_KINDS.has(n.kind) || ((n.kind === 'net.publish' || n.kind === 'net.subscribe') && n.config?.url)) real.add(`${name}: ${n.title}`);
          else if (n.kind === 'instr.open' || n.kind === 'mb.open' || /\/open$/.test(n.kind)) {
            // Only a constant wired straight in is followed; anything else is real.
            const k = n.inputs.findIndex((x) => x.id === 'resource' || x.id === 'device');
            const slot = k < 0 ? -1 : n.slotBase + k;
            const src = f.nodes.find((c) => c.role === 'const' && c.consumers.some((cs) => cs.some((x) => x.node === n.idx && x.slot === slot)));
            const v = typeof src?.value === 'string' ? alias(src.value) : null;
            if (n.kind === 'instr.open' && v && SIM.test(v)) simulated.add(v);
            else if (n.kind.endsWith('/open') && v && /^sim$/i.test(v)) simulated.add(`SIM::${n.kind.split('/')[0]}`);
            else real.add(v ? `${v} (${name})` : `${CHOSEN_WHILE_RUNNING} (${name})`);
          }
          for (const sf of n.struct?.frames ?? []) walkExec(sf);
        }
      };
      walkExec(prog.top);
    }
  }
  return { real: [...real], simulated: [...simulated], native: [...native], databases: [...databases] };
}

/** True when a run of these programs touches nothing outside the engine but simulated instruments. */
export function reachIsSimulatedOnly(r: Reach): boolean {
  return r.real.length === 0 && r.native.length === 0 && r.databases.length === 0;
}

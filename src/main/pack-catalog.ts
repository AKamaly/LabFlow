// Shell integration 2 (I17): pack nodes as main sees them. Pack code runs only in the engine process. Main keeps
// stand-in definitions built from the engine's NodeMeta, so doc:compile, the catalog and Quick Add
// know pack kinds; the engine compiles again with the real definitions when a program runs.
import { z } from 'zod';
import type { Category, NodeDef, NodeRegistry, PortDef } from '../engine/registry';
import type { ControlMeta, NodeMeta, PortsResult } from '../shared/catalog';

let metas = new Map<string, NodeMeta>();
let controls: ControlMeta[] = [];
let stubKinds: string[] = [];
const portCache = new Map<string, { inputs: PortDef[]; outputs: PortDef[] }>();
let askPorts: ((kind: string, config: Record<string, unknown>) => Promise<PortsResult>) | null = null;

const key = (kind: string, config: unknown) => `${kind}\0${JSON.stringify(config ?? {})}`;

/** A stand-in definition: ports from the engine's meta (or the last ports it resolved), any config, never evaluated here. */
function stub(m: NodeMeta): NodeDef<Record<string, unknown>> {
  const ports = (side: 'inputs' | 'outputs') => (cfg: Record<string, unknown>): PortDef[] =>
    portCache.get(key(m.kind, cfg))?.[side] ?? m.defaultPorts[side];
  return {
    kind: m.kind, title: m.title, category: m.category as Category, aliases: [...m.aliases], glyph: m.glyph, effects: m.effects, doc: m.doc,
    inputs: m.inputs === 'dynamic' ? ports('inputs') : m.inputs,
    outputs: m.outputs === 'dynamic' ? ports('outputs') : m.outputs,
    config: z.record(z.string(), z.unknown()),
    evaluate: () => {
      throw new Error(`${m.kind} runs in the engine only.`);
    },
  };
}

/** Replaces the pack stand-ins in `reg` with the engine's latest catalog. Core kinds are never touched. */
export function applyPackCatalog(reg: NodeRegistry, nodes: NodeMeta[], ctl: ControlMeta[]): void {
  for (const k of stubKinds) reg.unregister(k);
  portCache.clear();
  const packNodes = nodes.filter((n) => n.pack !== 'core' && !reg.get(n.kind));
  metas = new Map(packNodes.map((n) => [n.kind, n]));
  for (const n of packNodes) reg.register(stub(n), n.pack);
  stubKinds = packNodes.map((n) => n.kind);
  controls = ctl;
}

/** The engine's meta for a pack kind (its real config schema), or undefined for core kinds. */
export function packMeta(kind: string): NodeMeta | undefined {
  return metas.get(kind);
}

export function packControls(): ControlMeta[] {
  return controls;
}

/** Installs how main asks the engine for a pack node's ports. */
export function setPackPortsResolver(fn: typeof askPorts): void {
  askPorts = fn;
}

/** Ports of a pack node for a config, resolved in the engine and cached for compile. Undefined for core kinds. */
export async function packPorts(kind: string, config: Record<string, unknown>): Promise<PortsResult | undefined> {
  const m = metas.get(kind);
  if (!m) return undefined;
  if (m.inputs !== 'dynamic' && m.outputs !== 'dynamic') return { inputs: m.inputs, outputs: m.outputs };
  const hit = portCache.get(key(kind, config));
  if (hit) return hit;
  if (!askPorts) return m.defaultPorts;
  const r = await askPorts(kind, config);
  if (!('error' in r)) portCache.set(key(kind, config), r);
  return r;
}

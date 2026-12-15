// The node and control catalog as plain data: what the renderer, Quick Add, palettes and the Inspector read.
// Renderer-safe metadata; no evaluate functions cross the process boundary. The engine builds it with describe().
import { z } from 'zod';
import { declaredPorts, parseConfig, type NodeDef, type NodeRegistry, type PortDef } from '../engine/registry';
import type { ControlRegistry } from '../engine/packs/loader';
import type { PanelItem } from './model/types';

export type { PortDef, PortType } from '../engine/registry';

export interface NodeMeta {
  kind: string; title: string; category: string; aliases: string[]; glyph: string; effects: NodeDef['effects'];
  doc: string; pack: string;
  /** Static ports, or 'dynamic' when they depend on config (ask `lf.catalog.ports` / catalogPorts). */
  inputs: PortDef[] | 'dynamic';
  outputs: PortDef[] | 'dynamic';
  /** Ports for the default config. Lets the renderer draw a dynamic node before its ports arrive. */
  defaultPorts: { inputs: PortDef[]; outputs: PortDef[] };
  /** JSON Schema of the config (input side, so defaults are optional). `{}` when there is no config. */
  configSchema: object;
}

export type PortsResult = { inputs: PortDef[]; outputs: PortDef[] } | { error: string };
export interface ControlMeta {
  kind: string; title: string; group: string; roles: ('control' | 'indicator')[]; pack: string;
  defaults: Omit<PanelItem, 'id' | 'x' | 'y' | 'label' | 'kind'>;
  componentUrl: string;   // lfpack://<packId>/<path>, served by main (src/main/packs/protocol.ts)
}

/** The scheme main registers to serve pack renderer modules. */
export const PACK_SCHEME = 'lfpack';

/** The URL a pack file is served at in the renderer. */
export function packAssetUrl(packId: string, relPath: string): string {
  return `${PACK_SCHEME}://${packId}/${relPath.split('/').map(encodeURIComponent).join('/')}`;
}

/** A node's config schema as JSON Schema. Parts JSON Schema cannot express (transforms, refinements) become open. */
export function configJsonSchema(src: Pick<NodeDef<any>, 'config'> | z.ZodType | undefined): object {
  const schema = src instanceof z.ZodType ? src : src?.config;
  if (!schema) return {};
  try {
    return z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as object;
  } catch {
    return {};
  }
}

function jsonPorts(ports: PortDef[]): PortDef[] {
  return ports.map((p) => JSON.parse(JSON.stringify(p)) as PortDef);
}

function plainPorts(p: PortDef[] | ((c: any) => PortDef[])): PortDef[] | 'dynamic' {
  return typeof p === 'function' ? 'dynamic' : jsonPorts(p);
}

/** A node's declared ports for a config, as plain data. */
export function portsFor(def: NodeDef<any>, config: unknown): PortsResult {
  const parsed = parseConfig(def, config);
  if (!parsed.ok) return { error: parsed.error };
  try {
    const p = declaredPorts(def, parsed.config);
    return { inputs: jsonPorts(p.inputs), outputs: jsonPorts(p.outputs) };
  } catch (e) {
    return { error: `${def.kind}: ${(e as Error).message}` };
  }
}

/** Every registered node as plain data, sorted by kind. */
export function describe(reg: NodeRegistry): NodeMeta[] {
  return reg.list().map((d): NodeMeta => {
    const dflt = portsFor(d, {});
    return {
      kind: d.kind, title: d.title, category: d.category, aliases: [...d.aliases], glyph: d.glyph, effects: d.effects,
      doc: d.doc, pack: reg.packOf(d.kind) ?? 'core',
      inputs: plainPorts(d.inputs), outputs: plainPorts(d.outputs),
      defaultPorts: 'error' in dflt ? { inputs: [], outputs: [] } : dflt,
      configSchema: configJsonSchema(d),
    };
  }).sort((a, b) => a.kind.localeCompare(b.kind));
}

/** Every pack control kind as plain data. */
export function describeControls(controls: ControlRegistry): ControlMeta[] {
  return controls.list().map(({ def, pack }) => ({
    kind: def.kind, title: def.title, group: def.group, roles: [...def.roles], pack,
    defaults: structuredClone(def.defaults), componentUrl: packAssetUrl(pack, def.component),
  }));
}

/** A node's declared ports for a config, resolved in the engine (backs `lf.catalog.ports(kind, config)`). */
export function catalogPorts(reg: NodeRegistry, kind: string, config: unknown): PortsResult {
  const def = reg.get(kind);
  if (!def) return { error: `Unknown node kind ${kind}.` };
  return portsFor(def, config);
}

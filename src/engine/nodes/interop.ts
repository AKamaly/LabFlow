// interop.unmapped: the placeholder the VI translator leaves where a function, a subVI call or a structure
// could not be translated. It shows the original name and keeps the original port count and types, so wires stay in
// place. It never compiles: its settings check fails with the "was not translated" message, so the Errors list
// names every placeholder.
//
// LabVIEW is a trademark of National Instruments.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import type { Diagram, FramePath, ProgramDoc } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';

export const UNMAPPED_KIND = 'interop.unmapped';

/** The compile message for a placeholder. */
export function untranslatedMessage(name: string): string {
  return `${name} was not translated. Rebuild it, or run this program through the LabVIEW bridge.`;
}

const portSchema = z.object({ id: z.string().min(1), label: z.string(), type: dataTypeSchema });

export interface UnmappedConfig {
  name: string;
  source: 'function' | 'subvi' | 'structure';
  inputs: { id: string; label: string; type: DataType }[];
  outputs: { id: string; label: string; type: DataType }[];
  /** Event structures: the events each frame handles, in frame order. */
  events?: string[][];
}

const shape = z.object({
  name: z.string().default(''),
  source: z.enum(['function', 'subvi', 'structure']).default('function'),
  inputs: z.array(portSchema).default([]),
  outputs: z.array(portSchema).default([]),
  events: z.array(z.array(z.string())).optional(),
});

// A placeholder with a name never passes the settings check, so it can never compile or run. The empty default
// config passes, so the catalog can describe the node.
const configSchema = shape.superRefine((c, ctx) => {
  if (c.name) ctx.addIssue({ code: 'custom', message: untranslatedMessage(c.name) });
}) as unknown as z.ZodType<UnmappedConfig>;

/**
 * The ports a placeholder shows, read without the settings check. The catalog's port lookup
 * (ipc-handlers `catalogPorts`) calls this for interop.unmapped, since portsFor refuses its config.
 */
export function unmappedPorts(config: unknown): { inputs: PortDef[]; outputs: PortDef[] } {
  const r = shape.safeParse(config ?? {});
  if (!r.success) return { inputs: [], outputs: [] };
  return {
    inputs: r.data.inputs.map((p) => ({ ...p, optional: true })),
    outputs: r.data.outputs.map((p) => ({ ...p })),
  };
}

const unmapped: NodeDef<UnmappedConfig> = {
  kind: UNMAPPED_KIND, title: 'Not Translated', category: 'Program', aliases: [], glyph: '?',
  inputs: (c) => c.inputs.map((p) => ({ id: p.id, label: p.label, type: p.type, optional: true })),
  outputs: (c) => c.outputs.map((p) => ({ id: p.id, label: p.label, type: p.type })),
  config: configSchema, effects: 'pure',
  doc: 'Marks a function, subVI call or structure that the LabVIEW importer could not translate. It keeps the original '
    + 'name and ports so the wires stay put, and it stops the program from running until it is rebuilt with LabFlow '
    + 'nodes or the program is run through the LabVIEW bridge.',
  evaluate: (_i, _ctx, cfg) => {
    throw new Error(untranslatedMessage(cfg.name || 'This function'));
  },
};

export function registerInterop(reg: NodeRegistry): void {
  reg.register(unmapped);
}

export interface UntranslatedNode { frame: FramePath; nodeId: string; name: string; message: string }

/** Every placeholder in a program, with its frame path, for the Errors list. */
export function listUntranslated(doc: ProgramDoc): UntranslatedNode[] {
  const out: UntranslatedNode[] = [];
  const walk = (d: Diagram, path: FramePath) => {
    for (const n of d.nodes) {
      if (n.kind === UNMAPPED_KIND) {
        const name = String(n.config['name'] ?? '') || 'This function';
        out.push({ frame: path, nodeId: n.id, name, message: untranslatedMessage(name) });
      }
      for (const f of n.frames ?? []) walk(f.diagram, `${path ? `${path}/` : ''}${n.id}/${f.id}`);
    }
  };
  walk(doc.diagram, '');
  return out;
}

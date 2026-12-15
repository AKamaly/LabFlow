// Record nodes: build a record from fields, or pull fields out of one.
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import { typeLabel, type DataType } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry } from '../registry';
import { withArticle } from '../compile';

type Field = { name: string; type: DataType };
const fieldsSchema = z.array(z.object({ name: z.string().min(1), type: dataTypeSchema })).default([]).superRefine((f, ctx) => {
  const seen = new Set<string>();
  for (const x of f) {
    if (seen.has(x.name)) ctx.addIssue({ code: 'custom', message: `Field name "${x.name}" is used twice` });
    seen.add(x.name);
  }
});

const bundle: NodeDef<{ fields: Field[] }> = {
  kind: 'rec.bundle', title: 'Bundle', category: 'Records', aliases: ['bundle', 'record', 'cluster', 'make record'], glyph: '{}+',
  inputs: (c) => c.fields.map((f) => ({ id: f.name, label: f.name, type: f.type })),
  outputs: (c) => [{ id: 'rec', label: 'record', type: { k: 'record', fields: c.fields } }],
  config: z.object({ fields: fieldsSchema }), effects: 'pure',
  doc: 'Packs several named values into one record. The fields setting lists each field with its name and type, and each one gets an input.',
  evaluate: (i, _c, cfg) => ({ rec: Object.fromEntries(cfg.fields.map((f) => [f.name, i[f.name]])) }),
};

// The compiler fills `fields` from the wired record (inferConfig), so the output ports have types.
const unbundle: NodeDef<{ names: string[]; fields: Field[] }> = {
  kind: 'rec.unbundle', title: 'Unbundle', category: 'Records', aliases: ['unbundle', 'unpack', 'split record', 'cluster to elements'], glyph: '{}-',
  inputs: [{ id: 'rec', label: 'record', type: { any: true } }],
  outputs: (c) => c.names.map((n) => ({ id: n, label: n, type: c.fields.find((f) => f.name === n)?.type ?? { k: 'void' } })),
  config: z.object({ names: z.array(z.string()).default([]), fields: fieldsSchema.optional().transform((v) => v ?? []) }), effects: 'pure',
  doc: 'Pulls named fields out of a record, one output per name. The record on the input must contain every name. Each output takes its type from the record wired in.',
  inferConfig: (config, inTypes) => {
    const t = inTypes['rec'];
    if (!t) return { config };
    if (t.k !== 'record') return { error: `input record needs a record, but the wire brings ${withArticle(typeLabel(t))}.`, input: 'rec' };
    const names = Array.isArray(config['names']) ? (config['names'] as unknown[]).map(String) : [];
    const missing = names.find((n) => !t.fields.some((f) => f.name === n));
    if (missing !== undefined) return { error: `the record has no field named "${missing}".`, input: 'rec' };
    return { config: { ...config, fields: t.fields } };
  },
  evaluate: (i, _c, cfg) => {
    const rec = i.rec as Record<string, unknown> | null;
    if (!rec || typeof rec !== 'object') throw new Error('Unbundle needs a record on its input.');
    const out: Record<string, unknown> = {};
    for (const n of cfg.names) {
      if (!(n in rec)) throw new Error(`The record has no field named "${n}".`);
      out[n] = rec[n];
    }
    return out;
  },
};

export function registerRecords(reg: NodeRegistry): void {
  reg.register(bundle);
  reg.register(unbundle);
}

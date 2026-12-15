// Polymorphic programs (`.lfpoly`): a named list of program instances that share one call node. The
// caller picks the first instance whose connector accepts the wired types, or the one the user chose.
import { z } from 'zod';
import { FORMAT_VERSIONS, upgradeFile } from './migrate';

export interface PolyInstance { path: string; label: string }   // path relative to the .lfpoly file's folder
export interface PolyDoc { format: 'labflow.poly'; version: 1; name: string; description: string; instances: PolyInstance[] }

export const polySchema: z.ZodType<PolyDoc> = z.object({
  format: z.literal('labflow.poly'),
  version: z.literal(FORMAT_VERSIONS['labflow.poly']),
  name: z.string(),
  description: z.string().default(''),
  instances: z.array(z.object({ path: z.string().min(1), label: z.string().min(1) })).min(1),
}).superRefine((doc, ctx) => {
  const seen = new Set<string>();
  doc.instances.forEach((inst, i) => {
    if (seen.has(inst.label)) ctx.addIssue({ code: 'custom', path: ['instances', i, 'label'], message: `The label "${inst.label}" is used twice.` });
    seen.add(inst.label);
  });
}) as z.ZodType<PolyDoc>;

export function isPolyDoc(v: unknown): v is PolyDoc {
  return polySchema.safeParse(v).success;
}

export function parsePoly(text: string): { ok: true; doc: PolyDoc } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `This file is not a valid LabFlow polymorphic program: ${(e as Error).message}` };
  }
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== 'labflow.poly') {
    return { ok: false, error: 'This file is not a LabFlow polymorphic program.' };
  }
  const up = upgradeFile(raw, 'labflow.poly', 'polymorphic program');   // Migrate.ts
  if (!up.ok) return { ok: false, error: up.error };
  const r = polySchema.safeParse(up.doc);
  if (!r.success) {
    const issue = r.error.issues[0];
    return { ok: false, error: `This file is not a valid LabFlow polymorphic program: ${issue.path.join('.')}: ${issue.message}` };
  }
  return { ok: true, doc: r.data };
}

export function serializePoly(doc: PolyDoc): string {
  return JSON.stringify({ format: doc.format, version: doc.version, name: doc.name, description: doc.description,
    instances: doc.instances.map((i) => ({ path: i.path, label: i.label })) }, null, 2) + '\n';
}

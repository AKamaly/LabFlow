// Config forms from schemas. The catalog sends JSON Schema (zod schemas cannot cross IPC),
// so the work happens on JSON Schema; formFields(zod) converts first.
import { z } from 'zod';

export type Field = {
  key: string; label: string;
  control: 'text' | 'number' | 'bool' | 'select' | 'list' | 'fields' | 'json';
  options?: string[]; min?: number; max?: number;
};

type Json = Record<string, unknown>;

export function formFields(schema: z.ZodType): Field[] {
  let json: object;
  try {
    json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  } catch {
    return [];
  }
  return formFieldsFromJsonSchema(json);
}

/** "stopWhen" -> "Stop when", "pattern" -> "Pattern". */
export function fieldLabel(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function deref(s: unknown, root: Json): Json {
  let cur = (s ?? {}) as Json;
  for (let i = 0; i < 8 && typeof cur['$ref'] === 'string'; i++) {
    const ref = cur['$ref'] as string;
    const name = ref.replace(/^#\/(\$defs|definitions)\//, '');
    cur = (((root['$defs'] ?? root['definitions']) as Json | undefined)?.[name] ?? {}) as Json;
  }
  return cur;
}

function control(s: Json, root: Json): Omit<Field, 'key' | 'label'> {
  const type = s['type'];
  if (Array.isArray(s['enum']) && s['enum'].every((x) => typeof x === 'string')) {
    return { control: 'select', options: s['enum'] as string[] };
  }
  if (type === 'string') return { control: 'text' };
  if (type === 'number' || type === 'integer') {
    const f: Omit<Field, 'key' | 'label'> = { control: 'number' };
    const min = s['minimum'] ?? s['exclusiveMinimum'];
    const max = s['maximum'] ?? s['exclusiveMaximum'];
    if (typeof min === 'number') f.min = min;
    if (typeof max === 'number') f.max = max;
    return f;
  }
  if (type === 'boolean') return { control: 'bool' };
  if (type === 'array') {
    const items = deref(s['items'], root);
    if (items['type'] === 'string' && !Array.isArray(items['enum'])) return { control: 'list' };
    const props = items['properties'] as Json | undefined;
    if (items['type'] === 'object' && props && 'name' in props && 'type' in props) return { control: 'fields' };
  }
  return { control: 'json' };
}

export function formFieldsFromJsonSchema(schema: object): Field[] {
  const root = schema as Json;
  const obj = deref(root, root);
  const props = obj['properties'] as Json | undefined;
  if (obj['type'] !== 'object' || !props) return [];
  return Object.entries(props).map(([key, s]) => ({ key, label: fieldLabel(key), ...control(deref(s, root), root) }));
}

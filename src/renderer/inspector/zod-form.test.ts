import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dataTypeSchema } from '../../shared/model/schema';
import { formFields, formFieldsFromJsonSchema } from './zod-form';

// The config schemas of str.format and rec.bundle as the plan fixes them.
const strFormat = z.object({ pattern: z.string().default('%s') });
const recBundle = z.object({ fields: z.array(z.object({ name: z.string(), type: dataTypeSchema })).default([]) });

describe('formFields', () => {
  it('str.format gives one string field pattern', () => {
    expect(formFields(strFormat)).toEqual([{ key: 'pattern', label: 'Pattern', control: 'text' }]);
  });

  it('rec.bundle gives a field-list editor', () => {
    expect(formFields(recBundle)).toEqual([{ key: 'fields', label: 'Fields', control: 'fields' }]);
  });

  it('maps numbers with bounds, booleans, enums, string lists, and shows the rest as JSON', () => {
    const s = z.object({
      count: z.number().int().min(1).max(64),
      concat: z.boolean().default(false),
      mode: z.enum(['nearest', 'up', 'down']),
      names: z.array(z.string()),
      table: z.record(z.string(), z.number()),
    });
    expect(formFields(s)).toEqual([
      { key: 'count', label: 'Count', control: 'number', min: 1, max: 64 },
      { key: 'concat', label: 'Concat', control: 'bool' },
      { key: 'mode', label: 'Mode', control: 'select', options: ['nearest', 'up', 'down'] },
      { key: 'names', label: 'Names', control: 'list' },
      { key: 'table', label: 'Table', control: 'json' },
    ]);
  });

  it('reads JSON Schema from the catalog the same way', () => {
    expect(formFieldsFromJsonSchema(z.toJSONSchema(strFormat, { io: 'input' }) as object)).toEqual(formFields(strFormat));
    expect(formFieldsFromJsonSchema({})).toEqual([]);
  });
});

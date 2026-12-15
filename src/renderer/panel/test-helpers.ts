// Test-only helpers: checks that a value has the shape a DataType promises.
import { isAssignable, typeEquals, type DataType } from '../../shared/types/datatype';

export { isAssignable };

export function typeOfValueForTest(value: unknown, t: DataType): boolean {
  switch (t.k) {
    case 'f64': case 'i32': case 'u32': case 'time': case 'enum': return typeof value === 'number';
    case 'bool': return typeof value === 'boolean';
    case 'string': case 'path': case 'session': return typeof value === 'string';
    case 'array': return Array.isArray(value) && value.every((v) => typeOfValueForTest(v, t.of));
    case 'record': {
      if (typeof value !== 'object' || value === null) return false;
      const rec = value as Record<string, unknown>;
      return t.fields.every((f) => typeOfValueForTest(rec[f.name], f.type));
    }
    case 'waveform': return typeof value === 'object' && value !== null && Array.isArray((value as { y: unknown }).y);
    case 'error': return typeof value === 'object' && value !== null && typeof (value as { status: unknown }).status === 'boolean';
    case 'void': return value === undefined;
    case 'variant': return typeof value === 'object' && value !== null && 'type' in value && 'value' in value && 'attrs' in value;
    default: return true;
  }
}

export { typeEquals };

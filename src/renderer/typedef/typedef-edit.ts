// Pure edits for the type definition editor. Each returns a new TypeDefDoc; the inputs are never changed.
import type { DataType } from '../../shared/types/datatype';
import type { ControlKind } from '../../shared/model/types';
import type { TypeDefDoc } from '../../shared/model/typedef';
import { t as tr } from '../i18n';

export interface TypeChoice { key: string; label: string; type: DataType }

/** The types offered for a field, a list element or the whole definition. */
export const SIMPLE_TYPES: TypeChoice[] = [
  { key: 'f64', label: tr('classEditor.number'), type: { k: 'f64' } },
  { key: 'i32', label: tr('classEditor.integer'), type: { k: 'i32' } },
  { key: 'u32', label: tr('typedefEdit.unsignedInteger'), type: { k: 'u32' } },
  { key: 'bool', label: 'true/false', type: { k: 'bool' } },
  { key: 'string', label: tr('classEditor.text'), type: { k: 'string' } },
  { key: 'path', label: tr('classEditor.path'), type: { k: 'path' } },
  { key: 'time', label: tr('typedefEdit.time'), type: { k: 'time' } },
  { key: 'waveform', label: tr('classEditor.waveform'), type: { k: 'waveform' } },
  { key: 'error', label: tr('classEditor.error'), type: { k: 'error' } },
  { key: 'list.f64', label: tr('classEditor.listOfNumber'), type: { k: 'array', of: { k: 'f64' } } },
  { key: 'list.string', label: tr('typedefEdit.listOfText'), type: { k: 'array', of: { k: 'string' } } },
  { key: 'list.bool', label: tr('typedefEdit.listOfTrueFalse'), type: { k: 'array', of: { k: 'bool' } } },
];

/** Root kinds: the simple types plus record and choice. */
export const ROOT_TYPES: TypeChoice[] = [
  { key: 'record', label: tr('typedefEdit.record'), type: { k: 'record', fields: [{ name: 'field 1', type: { k: 'f64' } }] } },
  { key: 'enum', label: tr('typedefEdit.choice2'), type: { k: 'enum', items: [tr('typedefEdit.choice1')] } },
  ...SIMPLE_TYPES,
];

export function typeKey(t: DataType): string {
  if (t.k === 'array' && (t.of.k === 'f64' || t.of.k === 'string' || t.of.k === 'bool')) return `list.${t.of.k}`;
  if (t.k === 'record' || t.k === 'enum') return t.k;
  return SIMPLE_TYPES.some((c) => c.key === t.k) ? t.k : 'other';
}

const CONTROL_FOR: Record<string, ControlKind> = { record: 'record', enum: 'enum', bool: 'toggle', string: 'text', path: 'path',
  error: 'errorBox', waveform: 'graph', 'list.f64': 'array', 'list.string': 'array', 'list.bool': 'array' };

type Rec = Extract<DataType, { k: 'record' }>;
type Fields = Rec['fields'];

function withFields(doc: TypeDefDoc, f: (fields: Fields) => Fields): TypeDefDoc {
  if (doc.type.k !== 'record') return doc;
  return { ...doc, type: { k: 'record', fields: f(doc.type.fields.map((x) => ({ ...x }))) } };
}

function withItems(doc: TypeDefDoc, f: (items: string[]) => string[]): TypeDefDoc {
  if (doc.type.k !== 'enum') return doc;
  const items = f([...doc.type.items]);
  return { ...doc, type: { k: 'enum', items }, control: { ...doc.control, props: { ...doc.control.props, items: [...items] } } };
}

function freshName(base: string, taken: string[]): string {
  for (let i = taken.length + 1; ; i++) if (!taken.includes(`${base} ${i}`)) return `${base} ${i}`;
}

export function addField(doc: TypeDefDoc): TypeDefDoc {
  return withFields(doc, (fs) => [...fs, { name: freshName('field', fs.map((x) => x.name)), type: { k: 'f64' } }]);
}

export function removeField(doc: TypeDefDoc, i: number): TypeDefDoc {
  return withFields(doc, (fs) => fs.filter((_, j) => j !== i));
}

export function renameField(doc: TypeDefDoc, i: number, name: string): { doc: TypeDefDoc } | { error: string } {
  const n = name.trim();
  if (!n) return { error: tr('typedefEdit.aFieldNeedsAName') };
  if (doc.type.k === 'record' && doc.type.fields.some((f, j) => j !== i && f.name === n)) return { error: tr('typedefEdit.anotherFieldIsAlreadyCalled', { n }) };
  return { doc: withFields(doc, (fs) => fs.map((f, j) => (j === i ? { ...f, name: n } : f))) };
}

export function setFieldType(doc: TypeDefDoc, i: number, key: string): TypeDefDoc {
  const c = SIMPLE_TYPES.find((x) => x.key === key);
  if (!c) return doc;
  return withFields(doc, (fs) => fs.map((f, j) => (j === i ? { ...f, type: structuredClone(c.type) } : f)));
}

export function addChoice(doc: TypeDefDoc): TypeDefDoc {
  return withItems(doc, (items) => [...items, freshName(tr('typedefEdit.choice'), items)]);
}

export function removeChoice(doc: TypeDefDoc, i: number): TypeDefDoc {
  return withItems(doc, (items) => items.filter((_, j) => j !== i));
}

export function renameChoice(doc: TypeDefDoc, i: number, name: string): { doc: TypeDefDoc } | { error: string } {
  const n = name.trim();
  if (!n) return { error: tr('typedefEdit.aChoiceNeedsAName') };
  if (doc.type.k === 'enum' && doc.type.items.some((x, j) => j !== i && x === n)) return { error: tr('typedefEdit.anotherChoiceIsAlreadyCalled', { n }) };
  return { doc: withItems(doc, (items) => items.map((x, j) => (j === i ? n : x))) };
}

/** Changes what the whole definition is, with a matching control kind. */
export function setRootKind(doc: TypeDefDoc, key: string): TypeDefDoc {
  const c = ROOT_TYPES.find((x) => x.key === key);
  if (!c) return doc;
  const type = structuredClone(c.type);
  const props: Record<string, unknown> = type.k === 'enum' ? { items: [...type.items] } : {};
  return { ...doc, type, control: { kind: CONTROL_FOR[key] ?? 'numeric', props } };
}

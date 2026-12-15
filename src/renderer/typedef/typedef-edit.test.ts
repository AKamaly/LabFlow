import { describe, expect, it } from 'vitest';
import { newTypeDef } from '../../shared/model/typedef';
import { addChoice, addField, removeChoice, removeField, renameChoice, renameField, setFieldType, setRootKind, typeKey } from './typedef-edit';

const settings = newTypeDef('Settings', { k: 'record', fields: [{ name: 'gain', type: { k: 'f64' } }] });

describe('typedef editor edits', () => {
  it('adds, renames, retypes and removes record fields', () => {
    let d = addField(settings);
    expect(d.type).toEqual({ k: 'record', fields: [{ name: 'gain', type: { k: 'f64' } }, { name: 'field 2', type: { k: 'f64' } }] });
    const dup = renameField(d, 1, 'gain');
    expect(dup).toEqual({ error: 'Another field is already called "gain".' });
    d = (renameField(d, 1, 'label') as { doc: typeof d }).doc;
    d = setFieldType(d, 1, 'string');
    expect(d.type).toEqual({ k: 'record', fields: [{ name: 'gain', type: { k: 'f64' } }, { name: 'label', type: { k: 'string' } }] });
    d = removeField(d, 0);
    expect(d.type).toEqual({ k: 'record', fields: [{ name: 'label', type: { k: 'string' } }] });
    expect(settings.type).toEqual({ k: 'record', fields: [{ name: 'gain', type: { k: 'f64' } }] });   // inputs untouched
  });

  it('keeps an enum control in step with its choices', () => {
    let d = setRootKind(settings, 'enum');
    expect(d.type).toEqual({ k: 'enum', items: ['Choice 1'] });
    expect(d.control).toEqual({ kind: 'enum', props: { items: ['Choice 1'] } });
    d = addChoice(d);
    d = (renameChoice(d, 1, 'High') as { doc: typeof d }).doc;
    expect(d.control.props['items']).toEqual(['Choice 1', 'High']);
    d = removeChoice(d, 0);
    expect(d.type).toEqual({ k: 'enum', items: ['High'] });
    expect(renameChoice(d, 0, '  ')).toEqual({ error: 'A choice needs a name.' });
  });

  it('names types by key', () => {
    expect(typeKey({ k: 'array', of: { k: 'string' } })).toBe('list.string');
    expect(typeKey({ k: 'ref', path: 'x.lftype' })).toBe('other');
    expect(setRootKind(settings, 'list.f64').control.kind).toBe('array');
  });
});

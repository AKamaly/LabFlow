import { describe, expect, it } from 'vitest';
import { liveValue, newGlobals, parseGlobals, serializeGlobals, type GlobalsDoc } from './globals';

const doc: GlobalsDoc = {
  format: 'labflow.globals', version: 1, values: [
    { name: 'limit', type: { k: 'f64' }, value: 3.3 },
    { name: 'mode', type: { k: 'enum', items: ['Off', 'On'] }, value: 1 },
    { name: 'names', type: { k: 'array', of: { k: 'string' } }, value: ['a', 'b'] },
    { name: 'big', type: { k: 'i64' }, value: '9007199254740993' },
    { name: 'cal', type: { k: 'record', fields: [{ name: 'gain', type: { k: 'f64' } }] }, value: { gain: 1.5 } },
  ],
};

describe('shared values file (.lfglobals)', () => {
  it('globals file round-trips', () => {
    const text = serializeGlobals(doc);
    const back = parseGlobals(text);
    expect(back).toEqual({ ok: true, doc });
    if (back.ok) expect(serializeGlobals(back.doc)).toBe(text);
    expect(parseGlobals(serializeGlobals(newGlobals()))).toEqual({ ok: true, doc: newGlobals() });
  });

  it('refuses duplicate names, values that do not fit, newer files and bad JSON', () => {
    const dup = { ...doc, values: [doc.values[0], doc.values[0]] };
    expect(parseGlobals(JSON.stringify(dup))).toMatchObject({ ok: false, error: expect.stringContaining('"limit" is used twice') });
    const misfit = { ...doc, values: [{ name: 'limit', type: { k: 'i32' }, value: 1.5 }] };
    expect(parseGlobals(JSON.stringify(misfit))).toMatchObject({ ok: false, error: expect.stringContaining('limit needs a whole number') });
    expect(parseGlobals(JSON.stringify({ ...doc, version: 2 }))).toMatchObject({ ok: false, error: expect.stringContaining('newer LabFlow') });
    expect(parseGlobals('{"format": "labflow.globals",')).toMatchObject({ ok: false, error: expect.stringContaining('line 1') });
    expect(parseGlobals('{"format": "labflow.program"}')).toEqual({ ok: false, error: 'This file is not a LabFlow shared values file.' });
  });

  it('gives live values: i64 as bigint, others copied', () => {
    expect(liveValue(doc.values[3])).toBe(9007199254740993n);
    const names = liveValue(doc.values[2]) as string[];
    expect(names).toEqual(['a', 'b']);
    expect(names).not.toBe(doc.values[2].value);
  });
});

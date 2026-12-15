import { describe, expect, it } from 'vitest';
import { resolvePorts } from '../registry';
import { run, testRegistry } from './test-helpers';

describe('record nodes', () => {
  it('rec.unbundle picks named fields', () => {
    expect(run('rec.unbundle', { rec: { v: 1, ok: true } }, { names: ['ok'] })).toEqual({ ok: true });
  });
  it('rec.unbundle refuses a missing field', () => {
    expect(() => run('rec.unbundle', { rec: { v: 1 } }, { names: ['x'] })).toThrow('The record has no field named "x".');
  });
  it('rec.bundle builds a record with typed ports', () => {
    const fields = [{ name: 'v', type: { k: 'f64' } }, { name: 'ok', type: { k: 'bool' } }];
    expect(run('rec.bundle', { v: 1, ok: true }, { fields })).toEqual({ rec: { v: 1, ok: true } });
    const r = resolvePorts(testRegistry().get('rec.bundle')!, { fields }, { v: { k: 'f64' }, ok: { k: 'bool' } });
    expect(r).toMatchObject({ outputs: [{ type: { k: 'record', fields } }] });
  });
  it('rec.bundle rejects duplicate names', () => {
    expect(() => run('rec.bundle', {}, { fields: [{ name: 'a', type: { k: 'f64' } }, { name: 'a', type: { k: 'f64' } }] })).toThrow(/used twice/);
  });
  it('rec.unbundle output types come from fields', () => {
    const fields = [{ name: 'v', type: { k: 'f64' } }];
    const r = resolvePorts(testRegistry().get('rec.unbundle')!, { names: ['v'], fields }, { rec: { k: 'record', fields: fields as any } });
    expect(r).toMatchObject({ outputs: [{ id: 'v', type: { k: 'f64' } }] });
  });
});

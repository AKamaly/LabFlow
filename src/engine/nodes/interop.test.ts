import { describe, expect, it } from 'vitest';
import { describe as describeCatalog, portsFor } from '../../shared/catalog';
import { parseConfig } from '../registry';
import { makeCtx, testRegistry } from './test-helpers';
import { UNMAPPED_KIND, unmappedPorts, untranslatedMessage } from './interop';

const cfg = {
  name: 'Wait Until Next ms Multiple', source: 'function',
  inputs: [{ id: 'in0', label: 'millisecond multiple', type: { k: 'i32' } }],
  outputs: [{ id: 'out0', label: 'millisecond timer value', type: { k: 'i32' } }],
};

describe('interop.unmapped', () => {
  const def = testRegistry().get(UNMAPPED_KIND)!;

  it('is registered and the catalog can describe it', () => {
    expect(def.title).toBe('Not Translated');
    const meta = describeCatalog(testRegistry()).find((m) => m.kind === UNMAPPED_KIND)!;
    expect(meta.defaultPorts).toEqual({ inputs: [], outputs: [] });
  });

  it('a named placeholder never passes the settings check, with the plain message', () => {
    const r = parseConfig(def, cfg);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('Wait Until Next ms Multiple was not translated. Rebuild it, or run this program through the LabVIEW bridge.');
    expect('error' in portsFor(def, cfg)).toBe(true);
  });

  it('keeps the original port count and types for the editor', () => {
    expect(unmappedPorts(cfg)).toEqual({
      inputs: [{ id: 'in0', label: 'millisecond multiple', type: { k: 'i32' }, optional: true }],
      outputs: [{ id: 'out0', label: 'millisecond timer value', type: { k: 'i32' } }],
    });
    expect(unmappedPorts({ inputs: 'junk' })).toEqual({ inputs: [], outputs: [] });
  });

  it('refuses to run', () => {
    expect(() => def.evaluate({}, makeCtx(), { ...cfg, name: 'Thing' } as never)).toThrow(untranslatedMessage('Thing'));
  });
});

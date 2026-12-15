// ProgramDoc.reentrancy and the new tunnel modes in the saved format (schema version 1, optional fields).
import { describe, expect, it } from 'vitest';
import { applyOp } from './apply';
import { diffPrograms } from './diff';
import { mergePrograms } from './merge';
import { newProgram, parseProgram, serializeProgram } from './schema';

describe('program reentrancy setting', () => {
  it('a new program is non-reentrant', () => {
    expect(newProgram('P').reentrancy).toBe('nonReentrant');
  });

  it('round-trips through the file, and a file without it still loads without it', () => {
    const doc = { ...newProgram('P'), reentrancy: 'shared' as const };
    const back = parseProgram(serializeProgram(doc));
    expect(back.ok && back.doc.reentrancy).toBe('shared');
    const legacy = { ...newProgram('Old') };
    delete legacy.reentrancy;
    const text = serializeProgram(legacy);
    expect(text).not.toContain('reentrancy');
    const old = parseProgram(text);
    expect(old.ok && old.doc.reentrancy).toBeUndefined();
  });

  it('refuses an unknown value', () => {
    const text = serializeProgram(newProgram('P')).replace('"nonReentrant"', '"sometimes"');
    expect(parseProgram(text).ok).toBe(false);
  });

  it('setMeta changes it; diff and merge see it', () => {
    const a = newProgram('P');
    const b = applyOp(a, { op: 'setMeta', reentrancy: 'preallocated' });
    expect(b.reentrancy).toBe('preallocated');
    expect(diffPrograms(a, b).meta).toContainEqual({ path: 'reentrancy', before: 'nonReentrant', after: 'preallocated' });
    const merged = mergePrograms(a, b, a);
    expect(merged.conflicts).toEqual([]);
    expect(merged.doc.reentrancy).toBe('preallocated');
  });

  it('loop tunnels may be conditional or concatenating in the saved file', () => {
    const doc = newProgram('T');
    doc.diagram.nodes.push({ id: 'L', kind: 'loop.for', x: 0, y: 0, config: { tunnels: [{ id: 'a', dir: 'out', mode: 'conditional' },
      { id: 'b', dir: 'out', mode: 'concat' }], shifts: [], stopTerminal: true }, frames: [{ id: 'f0', diagram: { nodes: [], wires: [], notes: [] } }] });
    const back = parseProgram(serializeProgram(doc));
    expect(back.ok && back.doc.diagram.nodes[0].config).toMatchObject({ stopTerminal: true, tunnels: [{ mode: 'conditional' }, { mode: 'concat' }] });
  });
});

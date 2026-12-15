import { describe, expect, it } from 'vitest';
import { EXTRA_STRUCTURE_KINDS, extraFrameLabel, newExtraStructure } from '../../renderer/diagram/structure-extras';
import { structureKind } from './kinds';
import { compileDocs, diagram, errorsOf, program } from './test-docs';

describe('editor defaults for the new structures', () => {
  it('every new structure from the palette compiles as placed and is known to the engine', async () => {
    for (const kind of EXTRA_STRUCTURE_KINDS) {
      const s = newExtraStructure(kind, 's', 0, 0);
      expect(structureKind(kind)?.kind).toBe(kind);
      // A timed loop needs its stop wired: wire a constant true inside.
      if (kind === 'loop.timed') {
        s.frames![0].diagram = diagram([{ id: 't', kind: 'const', x: 0, y: 0, config: { type: { k: 'bool' }, value: true } }],
          [{ id: 'w', from: { node: 't', port: 'value' }, to: { node: '@out', port: 'stop' } }]);
      }
      const docs = { '/e/main.lfp': program('main', [], diagram([s], [])) };
      expect(errorsOf(compileDocs('/e/main.lfp', docs))).toEqual([]);
    }
  });

  it('labels disable frames by condition or state', () => {
    const c = newExtraStructure('disable.cond', 's', 0, 0);
    expect(c.frames!.map((f, k) => extraFrameLabel('disable.cond', f, k))).toEqual(['TARGET == "mac"', 'Default']);
    const a = newExtraStructure('disable.always', 's', 0, 0);
    expect(a.frames!.map((f, k) => extraFrameLabel('disable.always', f, k))).toEqual(['Enabled', 'Disabled']);
  });
});

import { describe, expect, it } from 'vitest';
import { renameProgramRefs, relativePath } from './refs';
import { node } from './test-fixtures';
import { newProgram } from './schema';
import type { ProgramDoc } from './types';

function withSub(path: string, nested = false): ProgramDoc {
  const doc = newProgram('P');
  const sub = node('s1', 'sub', 0, 0, { config: { path } });
  if (nested) {
    doc.diagram.nodes.push(node('L', 'loop.for', 0, 0, { frames: [{ id: 'f0', diagram: { nodes: [sub], wires: [], notes: [] } }] }));
  } else doc.diagram.nodes.push(sub);
  return doc;
}

describe('relativePath', () => {
  it('goes up and down', () => {
    expect(relativePath('/p/a', '/p/a/sub/x.lfp')).toBe('sub/x.lfp');
    expect(relativePath('/p/a', '/p/b/x.lfp')).toBe('../b/x.lfp');
    expect(relativePath('/p', '/p/x.lfp')).toBe('x.lfp');
  });
});

describe('renameProgramRefs', () => {
  it('updates two referencing programs and leaves an unrelated one alone', () => {
    const docs = {
      '/p/main.lfp': withSub('lib/calc.lfp'),
      '/p/other/deep.lfp': withSub('../lib/calc.lfp', true),
      '/p/unrelated.lfp': withSub('lib/other.lfp'),
    };
    const r = renameProgramRefs(docs, '/p/lib/calc.lfp', '/p/lib/math.lfp');
    expect(Object.keys(r).sort()).toEqual(['/p/main.lfp', '/p/other/deep.lfp']);
    expect(r['/p/main.lfp']).toEqual([{ op: 'setNodeConfig', frame: '', id: 's1', config: { path: 'lib/math.lfp' } }]);
    expect(r['/p/other/deep.lfp']).toEqual([{ op: 'setNodeConfig', frame: 'L/f0', id: 's1', config: { path: '../lib/math.lfp' } }]);
  });
  it('handles a move to another folder', () => {
    const r = renameProgramRefs({ '/p/main.lfp': withSub('calc.lfp') }, '/p/calc.lfp', '/p/sub/calc.lfp');
    expect(r['/p/main.lfp'][0]).toMatchObject({ config: { path: 'sub/calc.lfp' } });
  });
});

import { describe, expect, it } from 'vitest';
import { nodeCatalogEntries } from './catalog';

describe('palette entries', () => {
  it('never offers the import placeholder', () => {
    const e = nodeCatalogEntries([{ kind: 'num.add', title: 'Add', aliases: [], category: 'Math' }, { kind: 'interop.unmapped', title: 'Not Translated', aliases: [], category: 'Program' }]);
    expect(e.map((x) => x.id)).toEqual(['num.add']);
  });
});

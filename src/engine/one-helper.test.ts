// Minor 10: merge-duplicated helpers are gone. One case matcher (case-match.ts), one error helper (errflow noErr),
// one path joiner (shared/model/paths.ts) and one withArticle (structures/words.ts); the old homes re-export them.
import { describe, expect, it } from 'vitest';
import { resolvePath } from '../shared/model/paths';
import { withArticle as fromCompile } from './compile';
import { resolvePath as fromExec } from './exec';
import { withArticle } from './structures/words';
import * as errors from './nodes/errors';

describe('one helper each (Minor 10)', () => {
  it('compile.ts and exec.ts re-export the single implementations', () => {
    expect(fromCompile).toBe(withArticle);
    expect(fromExec).toBe(resolvePath);
    expect('noError' in errors).toBe(false);
  });

  it('the path joiner: absolute wins, never climbs above /, relative stays relative, empty folder only folds', () => {
    expect(resolvePath('/a/b', 'c/../d.lfp')).toBe('/a/b/d.lfp');
    expect(resolvePath('/a/b', '/x/./y.lftype')).toBe('/x/y.lftype');
    expect(resolvePath('/', '../../t.lftype')).toBe('/t.lftype');
    expect(resolvePath('lib', '../types/v.lftype')).toBe('types/v.lftype');   // typedef joinPath gave "/types/v.lftype"
    expect(resolvePath('lib', '../../v.lftype')).toBe('../v.lftype');
    expect(resolvePath('', 'types/./v.lftype')).toBe('types/v.lftype');      // typedef joinPath kept "types/./v.lftype"
  });
});

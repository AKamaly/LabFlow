import { describe, expect, it } from 'vitest';
import { joinPath } from './shell-ui';

describe('joinPath', () => {
  it('joins a project-relative path and folds . and ..', () => {
    expect(joinPath('/w/proj', 'a.lfp')).toBe('/w/proj/a.lfp');
    expect(joinPath('/w/proj', './lib/../b.lfp')).toBe('/w/proj/b.lfp');
    expect(joinPath('/w/proj', '../shared/c.lfp')).toBe('/w/shared/c.lfp');
    expect(joinPath('/w/proj', '/abs/d.lfp')).toBe('/abs/d.lfp');
  });
});

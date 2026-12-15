import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeWriteGuard } from './write-guard';

const guard = (project: string | null, open: string[] = []) => makeWriteGuard({ projectPath: () => project, openPaths: () => open });

describe('write guard', () => {
  it('writes inside the project folder and beside open programs', () => {
    const g = guard('/w/proj/p.lfproj', ['/elsewhere/lib/main.lfp']);
    expect(g.check('/w/proj/types/T.lftype', '.lftype')).toBe(resolve('/w/proj/types/T.lftype'));
    expect(g.check('/elsewhere/lib/C.lfclass', '.lfclass')).toBe(resolve('/elsewhere/lib/C.lfclass'));
  });

  it('refuses a path outside them, a traversal, a relative path and a wrong extension', () => {
    const g = guard('/w/proj/p.lfproj');
    expect(() => g.check('/Users/me/.zshrc.lftype', '.lftype')).toThrow('outside the project');
    expect(() => g.check('/w/proj/../../Users/me/Library/LaunchAgents/x.lftype', '.lftype')).toThrow('outside the project');
    expect(() => g.check('types/T.lftype', '.lftype')).toThrow('outside the project');
    expect(() => g.check('/w/proj/run.sh', '.lftype')).toThrow('is not a .lftype file');
    expect(() => guard(null).check('/w/proj/T.lftype', '.lftype')).toThrow('outside the project');
  });

  it('a path picked in a dialog is allowed anywhere', () => {
    const g = guard(null);
    g.grant('/Users/me/Desktop/Thing.lfclass');
    expect(g.check('/Users/me/Desktop/Thing.lfclass', '.lfclass')).toBe(resolve('/Users/me/Desktop/Thing.lfclass'));
    expect(() => g.check('/Users/me/Desktop/Other.lfclass', '.lfclass')).toThrow();
  });
});

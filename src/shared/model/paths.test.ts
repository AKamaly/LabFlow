// Windows paths: the shared path helpers are pure strings, so the Windows forms are pinned here on
// every platform. A dialog on Windows gives 'C:\Users\me\a.lfp'; a sub node's saved path is always 'lib/b.lfp'.
import { win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { baseName, isAbsPath, isWinAbsPath, parentDir, relativePath, resolvePath, winRoot } from './paths';

describe('Windows absolute paths', () => {
  it('recognises drive and UNC roots, and leaves posix paths alone', () => {
    expect(winRoot('C:\\a\\b.lfp')).toBe('C:\\');
    expect(winRoot('d:/a/b.lfp')).toBe('d:/');
    expect(winRoot('\\\\server\\share\\a.lfp')).toBe('\\\\server\\share\\');
    expect(winRoot('/Users/me/a.lfp')).toBe('');
    expect(winRoot('lib/a.lfp')).toBe('');
    expect(isAbsPath('C:\\a.lfp')).toBe(true);
    expect(isAbsPath('/a.lfp')).toBe(true);
    expect(isAbsPath('a.lfp')).toBe(false);
    expect(isAbsPath('C:a.lfp')).toBe(false);
    expect(isWinAbsPath('/a.lfp')).toBe(false);
  });

  it('resolves a saved relative path against a Windows folder exactly as node:path.win32 does', () => {
    const cases: [string, string][] = [
      ['C:\\Users\\me\\proj', 'lib/a.lfp'],
      ['C:\\Users\\me\\proj', '../shared/b.lfp'],
      ['C:\\Users\\me\\proj\\lib', './deep/../c.lfp'],
      ['C:\\', 'x.lfp'],
      ['\\\\server\\share\\proj', 'lib/a.lfp'],
      ['C:\\Users\\me\\proj', 'D:\\other\\z.lfp'],
    ];
    for (const [dir, rel] of cases) expect(resolvePath(dir, rel), `${dir} + ${rel}`).toBe(win32.resolve(dir, rel));
    expect(resolvePath('C:/Users/me', 'a/b.lfp')).toBe('C:/Users/me/a/b.lfp');
    expect(resolvePath('C:\\', '..\\..\\x.lfp')).toBe('C:\\x.lfp');
  });

  it('keeps the posix behaviour unchanged', () => {
    expect(resolvePath('/a/b', 'c/../d.lfp')).toBe('/a/b/d.lfp');
    expect(resolvePath('/a/b', '/x/./y.lftype')).toBe('/x/y.lftype');
    expect(resolvePath('', '../a/./b.lfp')).toBe('../a/b.lfp');
    expect(resolvePath('/a', 'back\\slash.lfp')).toBe('/a/back\\slash.lfp');
  });

  it('parentDir and baseName split on either separator in a Windows path', () => {
    expect(parentDir('C:\\Users\\me\\a.lfp')).toBe('C:\\Users\\me');
    expect(parentDir('C:\\a.lfp')).toBe('C:\\');
    expect(parentDir('C:/Users/me/a.lfp')).toBe('C:/Users/me');
    expect(parentDir('/a.lfp')).toBe('/');
    expect(parentDir('/a/b.lfp')).toBe('/a');
    expect(parentDir('a.lfp')).toBe('');
    expect(baseName('C:\\Users\\me\\a.lfp')).toBe('a.lfp');
    expect(baseName('/Users/me/a.lfp')).toBe('a.lfp');
    expect(baseName('a.lfp')).toBe('a.lfp');
  });

  it('relativePath gives the "/" form saved in files, from Windows paths too', () => {
    expect(relativePath('C:\\Users\\me\\proj', 'C:\\Users\\me\\proj\\lib\\a.lfp')).toBe('lib/a.lfp');
    expect(relativePath('C:\\Users\\me\\proj\\lib', 'C:\\Users\\me\\proj\\b.lfp')).toBe('../b.lfp');
    expect(relativePath('c:\\Users\\me', 'C:\\Users\\me\\b.lfp')).toBe('b.lfp');
    expect(relativePath('C:\\a', 'D:\\b\\c.lfp')).toBe('D:\\b\\c.lfp');
    expect(relativePath('/a/b', '/a/c/d.lfp')).toBe('../c/d.lfp');
  });
});

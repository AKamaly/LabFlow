import { describe, expect, it } from 'vitest';
import { mergeUpdateInfos, parseUpdateYml, stringifyUpdateYml } from './yml';

// The layout electron-builder 26 writes (js-yaml dump of the update info).
const ARM = `version: 1.1.0
files:
  - url: LabFlow-1.1.0-arm64-mac.zip
    sha512: dGhlIGFybTY0IHppcA+/==
    size: 301234567
    blockMapSize: 312345
  - url: LabFlow-1.1.0-arm64.dmg
    sha512: YXJtIGRtZw==
    size: 294896610
path: LabFlow-1.1.0-arm64-mac.zip
sha512: dGhlIGFybTY0IHppcA+/==
releaseDate: '2026-12-14T10:00:00.000Z'
`;
const X64 = `version: 1.1.0
files:
  - url: LabFlow-1.1.0-mac.zip
    sha512: "eDY0IHppcA=="
    size: 311111111
path: LabFlow-1.1.0-mac.zip
sha512: eDY0IHppcA==
releaseNotes: |-
  First line
  - not a file: really
releaseDate: '2026-12-14T11:00:00.000Z'
`;

describe('update feed files (latest*.yml)', () => {
  it('reads electron-builder\'s layout: version, files with url, sha512 and size, and the top-level keys', () => {
    const info = parseUpdateYml(ARM);
    expect(info.version).toBe('1.1.0');
    expect(info.files).toEqual([
      { url: 'LabFlow-1.1.0-arm64-mac.zip', sha512: 'dGhlIGFybTY0IHppcA+/==', size: 301234567, blockMapSize: 312345 },
      { url: 'LabFlow-1.1.0-arm64.dmg', sha512: 'YXJtIGRtZw==', size: 294896610 },
    ]);
    expect(info.path).toBe('LabFlow-1.1.0-arm64-mac.zip');
    expect(info.releaseDate).toBe('2026-12-14T10:00:00.000Z');
  });

  it('unquotes values and skips block scalars it does not keep (releaseNotes)', () => {
    const info = parseUpdateYml(X64);
    expect(info.files).toEqual([{ url: 'LabFlow-1.1.0-mac.zip', sha512: 'eDY0IHppcA==', size: 311111111 }]);
    expect(info.releaseNotes).toBeUndefined();
    expect(info.releaseDate).toBe('2026-12-14T11:00:00.000Z');
  });

  it('refuses a file with no version or no files', () => {
    expect(() => parseUpdateYml('files:\n  - url: a.zip\n    sha512: x\n')).toThrow(/no version/);
    expect(() => parseUpdateYml('version: 1.0.0\npath: a.zip\n')).toThrow(/no files/);
    expect(() => parseUpdateYml('version: 1.0.0\nfiles:\n  - url: a.zip\n')).toThrow(/no files/);
  });

  it('writes what it reads (round trip), quoting dates and odd text', () => {
    const info = parseUpdateYml(ARM);
    const text = stringifyUpdateYml(info);
    expect(text).toContain("releaseDate: '2026-12-14T10:00:00.000Z'");
    expect(text).toContain('  - url: LabFlow-1.1.0-arm64-mac.zip\n    sha512: dGhlIGFybTY0IHppcA+/==\n    size: 301234567');
    expect(parseUpdateYml(text)).toEqual(info);
    expect(parseUpdateYml(stringifyUpdateYml({ version: '1.0.0', files: [{ url: "it's here: a.zip", sha512: 'x' }] })).files[0]!.url).toBe("it's here: a.zip");
  });

  it('merges the arm64 and x64 Mac feeds into one that lists both zips', () => {
    const merged = mergeUpdateInfos([parseUpdateYml(ARM), parseUpdateYml(X64)]);
    expect(merged.files.map((f) => f.url)).toEqual(['LabFlow-1.1.0-arm64-mac.zip', 'LabFlow-1.1.0-arm64.dmg', 'LabFlow-1.1.0-mac.zip']);
    expect(merged.path).toBe('LabFlow-1.1.0-arm64-mac.zip');
    expect(merged.releaseDate).toBe('2026-12-14T11:00:00.000Z');
    expect(() => mergeUpdateInfos([parseUpdateYml(ARM), parseUpdateYml(X64.replace(/1\.1\.0/g, '1.2.0'))])).toThrow(/different versions/);
    expect(() => mergeUpdateInfos([parseUpdateYml(ARM), parseUpdateYml(ARM.replace('YXJtIGRtZw==', 'b3RoZXI='))])).toThrow(/two different checksums/);
  });
});

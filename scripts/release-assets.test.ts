// The release files (the merged Mac feed, SHA256SUMS.txt, the tag check).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script without types
import { checkVersion, collect, RELEASE_FILE, writeSums } from './release-assets.mjs';
import { parseUpdateYml } from '../src/main/updater/yml';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(join(os.tmpdir(), 'lf-rel-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const put = (p: string, text: string) => {
  fs.mkdirSync(join(p, '..'), { recursive: true });
  fs.writeFileSync(p, text);
};
const hex = (text: string) => createHash('sha256').update(text).digest('hex');

describe('release files', () => {
  it('the tag must be v + package.json version', () => {
    expect(() => checkVersion('v1.1.0', '1.1.0')).not.toThrow();
    expect(() => checkVersion('refs/tags/v1.1.0', '1.1.0')).not.toThrow();
    expect(() => checkVersion('v1.1.1', '1.1.0')).toThrow(/does not match/);
    expect(() => checkVersion('1.1.0', '1.1.0')).toThrow(/does not match/);
  });

  it('knows which files a release carries', () => {
    for (const n of ['LabFlow-1.1.0-arm64.dmg', 'LabFlow-1.1.0-mac.zip', 'LabFlow-Setup-1.1.0-x64.exe', 'LabFlow-Setup-1.1.0-x64.exe.blockmap',
      'LabFlow-1.1.0-x86_64.AppImage', 'LabFlow-1.1.0-amd64.deb', 'latest.yml', 'latest-mac.yml', 'latest-linux.yml']) expect(RELEASE_FILE.test(n), n).toBe(true);
    for (const n of ['builder-debug.yml', 'builder-effective-config.yaml', 'SHA256SUMS.txt', 'config.json']) expect(RELEASE_FILE.test(n), n).toBe(false);
  });

  it('collects the build folders, merges the two Mac feeds, and writes SHA256SUMS.txt', () => {
    const a = tmp();
    put(join(a, 'dist-mac-arm64', 'LabFlow-1.1.0-arm64-mac.zip'), 'arm zip');
    put(join(a, 'dist-mac-arm64', 'latest-mac.yml'), 'version: 1.1.0\nfiles:\n  - url: LabFlow-1.1.0-arm64-mac.zip\n    sha512: QQ==\n    size: 7\npath: LabFlow-1.1.0-arm64-mac.zip\nsha512: QQ==\n');
    put(join(a, 'dist-mac-x64', 'LabFlow-1.1.0-mac.zip'), 'x64 zip');
    put(join(a, 'dist-mac-x64', 'latest-mac.yml'), 'version: 1.1.0\nfiles:\n  - url: LabFlow-1.1.0-mac.zip\n    sha512: Qg==\n    size: 7\npath: LabFlow-1.1.0-mac.zip\nsha512: Qg==\n');
    put(join(a, 'dist-win-x64', 'LabFlow-Setup-1.1.0-x64.exe'), 'exe');
    put(join(a, 'dist-win-x64', 'latest.yml'), 'version: 1.1.0\nfiles:\n  - url: LabFlow-Setup-1.1.0-x64.exe\n    sha512: Qw==\n');
    put(join(a, 'dist-win-x64', 'builder-debug.yml'), 'ignored');
    const out = join(tmp(), 'release');
    const names = collect(a, out);
    expect(names).toEqual(['LabFlow-1.1.0-arm64-mac.zip', 'LabFlow-1.1.0-mac.zip', 'LabFlow-Setup-1.1.0-x64.exe', 'latest-mac.yml', 'latest.yml']);
    const mac = parseUpdateYml(fs.readFileSync(join(out, 'latest-mac.yml'), 'utf8'));
    expect(mac.files.map((f) => f.url)).toEqual(['LabFlow-1.1.0-arm64-mac.zip', 'LabFlow-1.1.0-mac.zip']);
    const sums = fs.readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
    expect(sums).toHaveLength(5);
    expect(sums[0]).toBe(`${hex('arm zip')}  LabFlow-1.1.0-arm64-mac.zip`);
    expect(sums[2]).toBe(`${hex('exe')}  LabFlow-Setup-1.1.0-x64.exe`);
  });

  it('refuses two different files with one name', () => {
    const a = tmp();
    put(join(a, 'one', 'LabFlow-1.1.0.dmg'), 'a');
    put(join(a, 'two', 'LabFlow-1.1.0.dmg'), 'b');
    expect(() => collect(a, join(tmp(), 'out'))).toThrow(/Two different files/);
  });

  it('sums a local dist folder and skips what is not a release file', () => {
    const d = tmp();
    put(join(d, 'LabFlow-1.1.0-arm64.dmg'), 'dmg');
    put(join(d, 'builder-debug.yml'), 'x');
    fs.mkdirSync(join(d, 'mac-arm64'));
    expect(writeSums(d)).toEqual(['LabFlow-1.1.0-arm64.dmg']);
    expect(() => writeSums(tmp())).toThrow(/No release files/);
  });
});

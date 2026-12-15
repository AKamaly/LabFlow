// Clean-room guard: no file in the repo or a build may be byte-identical to a file in the vendor reference folder.
// The hash list is written once, outside the repo, by `node scripts/clean-room-hashes.mjs <reference-root>`. When it is
// absent this test skips with a warning. Override the list path with LABFLOW_NI_HASHES.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { DEFAULT_LIST, electronZips, EMPTY_SHA256, hashTree, identicalUpstreamCopies, identicalZipCopies, parseHashList, sha256File } from './clean-room-hashes.mjs';

const repo = resolve(__dirname, '..');
const list: string = process.env['LABFLOW_NI_HASHES'] ?? DEFAULT_LIST;
const BUILD_DIRS = ['out', 'dist', 'release'];

function repoFiles(): string[] {
  const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repo, encoding: 'utf8' })
    .split('\0').filter(Boolean).map((f) => join(repo, f));
  const built: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) built.push(p);
    }
  };
  for (const d of BUILD_DIRS) if (existsSync(join(repo, d))) walk(join(repo, d));
  return [...new Set([...tracked, ...built])].filter((f) => existsSync(f) && lstatSync(f).isFile());
}

describe('NI hash guard', () => {
  it.skipIf(!existsSync(list))('no repo or build file matches a hash in the reference list', () => {
    const banned: Set<string> = parseHashList(readFileSync(list, 'utf8'));
    const hits = repoFiles().filter((f) => banned.has(sha256File(f)));
    // Project policy (2026-12-14): a BUILD file is exempt only when it is byte-identical, with the same name, to a file
    // in our own node_modules (npm packages, and Electron's download under electron/dist). NI redistributes some of
    // the same open-source files. Tracked and untracked source files are never exempt.
    const isBuild = (f: string) => BUILD_DIRS.some((d) => f.startsWith(join(repo, d) + '/'));
    const exempt: Map<string, string> = identicalUpstreamCopies(hits.filter(isBuild), [join(repo, 'node_modules')]);
    const electronVersion: string = JSON.parse(readFileSync(join(repo, 'node_modules/electron/package.json'), 'utf8')).version;
    const left = hits.filter((f) => isBuild(f) && !exempt.has(f));
    if (left.length) for (const [f, up] of identicalZipCopies(left, electronZips(electronVersion))) exempt.set(f, up);
    for (const [f, up] of exempt) console.warn(`NI hash guard: exempt ${f.slice(repo.length + 1)} (identical to ${up.startsWith(repo) ? up.slice(repo.length + 1) : up})`);
    expect(hits.filter((f) => !exempt.has(f)).map((f) => f.slice(repo.length + 1))).toEqual([]);
  }, 180_000); // hashing a packaged build (~700 MB) takes longer than the default 5 s

  it('warns when the reference folder hash list is absent', () => {
    if (!existsSync(list)) console.warn(`NI hash guard skipped: ${list} is absent. Run node scripts/clean-room-hashes.mjs <reference-root> once.`);
    expect(true).toBe(true);
  });

  it('exempts a build file only when an upstream file has the same name and the same bytes', () => {
    const root = mkdtempSync(join(tmpdir(), 'lf-niexempt-'));
    try {
      mkdirSync(join(root, 'dist'), { recursive: true });
      mkdirSync(join(root, 'node_modules', 'pkg', 'lib'), { recursive: true });
      writeFileSync(join(root, 'node_modules', 'pkg', 'lib', 'same.dll'), 'third-party');
      writeFileSync(join(root, 'node_modules', 'pkg', 'lib', 'renamed.dll'), 'other');
      writeFileSync(join(root, 'dist', 'same.dll'), 'third-party');        // identical copy: exempt
      writeFileSync(join(root, 'dist', 'changed.dll'), 'tampered');        // no upstream file with that name
      writeFileSync(join(root, 'dist', 'other.dll'), 'other');             // same bytes, different name: not exempt
      const hits = ['same.dll', 'changed.dll', 'other.dll'].map((n) => join(root, 'dist', n));
      const exempt: Map<string, string> = identicalUpstreamCopies(hits, [join(root, 'node_modules')]);
      expect([...exempt.keys()]).toEqual([join(root, 'dist', 'same.dll')]);
      writeFileSync(join(root, 'dist', 'same.dll'), 'third-party, edited');
      expect(identicalUpstreamCopies([join(root, 'dist', 'same.dll')], [join(root, 'node_modules')]).size).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Windows: the fixture zip is made with the `zip` command, which Windows does not ship.
  it.skipIf(process.platform === 'win32')('exempts a build file identical to a member of an Electron download zip, by name and bytes', () => {
    const root = mkdtempSync(join(tmpdir(), 'lf-nizip-'));
    try {
      mkdirSync(join(root, 'z'));
      writeFileSync(join(root, 'z', 'icd.json'), '{"a":1}');
      execFileSync('zip', ['-q', join(root, 'electron-v1.2.3-win32-x64.zip'), 'icd.json'], { cwd: join(root, 'z') });
      mkdirSync(join(root, 'dist'));
      writeFileSync(join(root, 'dist', 'icd.json'), '{"a":1}');
      expect(electronZips('1.2.3', root)).toEqual([join(root, 'electron-v1.2.3-win32-x64.zip')]);
      expect(electronZips('9.9.9', root)).toEqual([]);
      expect(identicalZipCopies([join(root, 'dist', 'icd.json')], electronZips('1.2.3', root)).size).toBe(1);
      writeFileSync(join(root, 'dist', 'icd.json'), '{"a":2}');
      expect(identicalZipCopies([join(root, 'dist', 'icd.json')], electronZips('1.2.3', root)).size).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('hashes a tree, skipping our own top-level folders, and parses the list without the empty-file hash', () => {
    const root = mkdtempSync(join(tmpdir(), 'lf-nihash-'));
    try {
      mkdirSync(join(root, 'vendor', 'icons'), { recursive: true });
      mkdirSync(join(root, 'app'));
      writeFileSync(join(root, 'vendor', 'icons', 'a.bin'), 'alpha');
      writeFileSync(join(root, 'vendor', 'b.bin'), 'beta');
      writeFileSync(join(root, 'vendor', 'empty'), '');
      writeFileSync(join(root, 'app', 'ours.txt'), 'ours');
      writeFileSync(join(root, 'plan.md'), 'plan');
      const hashes: string[] = hashTree(root);
      expect(hashes).toHaveLength(3);
      expect(hashes).toContain(sha256File(join(root, 'vendor', 'b.bin')));
      expect(hashes).not.toContain(sha256File(join(root, 'app', 'ours.txt')));
      const parsed: Set<string> = parseHashList(`# list\n${hashes.join('\n')}\n\n${'A'.repeat(64)}  some/path\n`);
      expect(parsed.has(EMPTY_SHA256)).toBe(false);
      expect(parsed.size).toBe(3);
      expect(parsed.has('a'.repeat(64))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

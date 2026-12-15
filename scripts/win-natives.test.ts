// The Windows build stages koffi's win32 build at the version the lockfile pins.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const w = require('./win-natives.cjs') as {
  wantedPackages(root?: string): { name: string; version: string; integrity: string; file: string }[];
  integrityMatches(bytes: Buffer, integrity: string): boolean;
  stageWinNatives(o: { root: string; out?: string; log?: (s: string) => void; pack?: (pkg: { name: string; version: string }, dest: string) => void }): { name: string; from: string }[];
  requiredWinFiles(resources: string): string[];
};
const ROOT = join(__dirname, '..');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A root with a lockfile pinning the package; `installed` puts it in node_modules too. */
function fakeRoot(installed: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'lf-winnat-'));
  dirs.push(root);
  const lock = { packages: {
    'node_modules/koffi': { version: '9.9.9', optionalDependencies: { '@koromix/koffi-win32-x64': '9.9.9' } },
    'node_modules/@koromix/koffi-win32-x64': { version: '9.9.9', integrity: 'sha512-y' },
  } };
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify(lock));
  const put = (dir: string, version: string, file: string) => {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version }));
    writeFileSync(join(dir, file), 'bin');
  };
  if (installed) {
    put(join(root, 'node_modules/@koromix/koffi-win32-x64'), '9.9.9', 'win32_x64/koffi.node');
  }
  return { root, put };
}

describe('Windows native packages', () => {
  it('takes the exact version the installed koffi pins from package-lock.json', () => {
    const want = w.wantedPackages(ROOT);
    const koffi = JSON.parse(readFileSync(join(ROOT, 'node_modules/koffi/package.json'), 'utf8')) as { version: string };
    expect(want.map((p) => [p.name, p.version])).toEqual([
      ['@koromix/koffi-win32-x64', koffi.version],
    ]);
    for (const p of want) expect(p.integrity).toMatch(/^sha512-/);
  });

  it('checks a downloaded tarball against the lockfile integrity', () => {
    const bytes = Buffer.from('tarball');
    const good = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    expect(w.integrityMatches(bytes, good)).toBe(true);
    expect(w.integrityMatches(Buffer.from('other'), good)).toBe(false);
    expect(w.integrityMatches(bytes, 'nonsense')).toBe(false);
  });

  it('copies from node_modules when npm installed them (Windows CI), and never downloads', () => {
    const { root } = fakeRoot(true);
    const done = w.stageWinNatives({ root, log: () => {}, pack: () => { throw new Error('no download expected'); } });
    expect(done.map((d) => d.from)).toEqual(['node_modules']);
    for (const f of w.requiredWinFiles(join(root, 'build/win-natives'))) expect(readFileSync(f, 'utf8')).toBe('bin');
    // A second run finds them staged.
    expect(w.stageWinNatives({ root, log: () => {} }).map((d) => d.from)).toEqual(['staged']);
  });

  it('packs the exact version when node_modules lacks it (a Mac), and fails when the copy is not whole', () => {
    const { root, put } = fakeRoot(false);
    const asked: string[] = [];
    const done = w.stageWinNatives({ root, log: () => {}, pack: (pkg, dest) => {
      asked.push(`${pkg.name}@${pkg.version}`);
      put(dest, pkg.version, 'win32_x64/koffi.node');
    } });
    expect(asked).toEqual(['@koromix/koffi-win32-x64@9.9.9']);
    expect(done.map((d) => d.from)).toEqual(['npm pack']);
    const { root: bare } = fakeRoot(false);
    expect(() => w.stageWinNatives({ root: bare, log: () => {}, pack: () => {} })).toThrow(/has no win32_x64\/koffi\.node after staging/);
  });

  it('the packaged app must carry koffi.node under resources/node_modules', () => {
    expect(w.requiredWinFiles('R').map((f) => f.split(/[\\/]/).join('/'))).toEqual([
      'R/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node',
    ]);
  });
});

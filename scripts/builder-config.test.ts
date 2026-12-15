// The packaged app's fuses and entitlements.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const CONFIG = join(__dirname, '../electron-builder.config.cjs');
const load = (env: Record<string, string | undefined>) => {
  const saved = process.env.LF_TEST_BUILD;
  if (env.LF_TEST_BUILD === undefined) delete process.env.LF_TEST_BUILD; else process.env.LF_TEST_BUILD = env.LF_TEST_BUILD;
  delete require.cache[require.resolve(CONFIG)];
  try {
    return require(CONFIG) as { electronFuses?: Record<string, boolean>; [k: string]: any };
  } finally {
    if (saved === undefined) delete process.env.LF_TEST_BUILD; else process.env.LF_TEST_BUILD = saved;
  }
};

describe('packaged app hardening', () => {
  it('sets the fuses: no NODE_OPTIONS, no --inspect, asar only with integrity, RunAsNode kept for the native host', () => {
    expect(load({}).electronFuses).toEqual({
      runAsNode: true,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: true,
    });
  });

  it('a test build (LF_TEST_BUILD=1) keeps --inspect for Playwright, nothing else changes', () => {
    expect(load({ LF_TEST_BUILD: '1' }).electronFuses).toMatchObject({ enableNodeCliInspectArguments: true, enableNodeOptionsEnvironmentVariable: false });
  });

  it('RunAsNode is still needed: the native host is forked with ELECTRON_RUN_AS_NODE', () => {
    expect(readFileSync(join(__dirname, '../src/engine/native/client.ts'), 'utf8')).toContain("ELECTRON_RUN_AS_NODE: '1'");
  });

  // GitHub Releases, so electron-builder writes the update feeds and resources/app-update.yml.
  it('publishes to GitHub Releases of AKamaly/LabFlow (feeds and blockmaps), unsigned on Windows', () => {
    const c = load({});
    expect(c.publish).toEqual({ provider: 'github', owner: 'AKamaly', repo: 'LabFlow', releaseType: 'draft' });
    expect(c.detectUpdateChannel).toBe(false);
    // No publisherName: electron-updater then skips the Windows signature check, which an unsigned installer fails.
    expect(c.win.verifyUpdateCodeSignature).toBe(false);
    expect(c.win.publisherName).toBeUndefined();
    expect(c.win.signtoolOptions?.publisherName).toBeUndefined();
  });

  it('builds the Mac as dmg and zip for the arch the command line picks, Windows x64 NSIS, Linux x64 AppImage and deb', () => {
    const c = load({});
    // No fixed arch list: each release job passes --arm64 or --x64 and must build only that Mac.
    expect(c.mac.target).toEqual(['dmg', 'zip']);
    expect(c.win.target).toEqual([{ target: 'nsis', arch: ['x64'] }]);
    expect(c.linux.target).toEqual([{ target: 'AppImage', arch: ['x64'] }, { target: 'deb', arch: ['x64'] }]);
    expect(c.nsis.artifactName).toBe('${productName}-Setup-${version}-${arch}.${ext}');
    expect(c.asarUnpack).toContain('**/node_modules/koffi/**');
  });

  it('ships THIRD-PARTY-NOTICES.md and LICENSE, and marks a test build so its updater stays off', () => {
    expect(load({}).extraResources).toEqual(expect.arrayContaining([
      { from: 'THIRD-PARTY-NOTICES.md', to: 'THIRD-PARTY-NOTICES.md' }, { from: 'LICENSE', to: 'LICENSE' }]));
    expect(load({}).extraMetadata).toBeUndefined();
    expect(load({ LF_TEST_BUILD: '1' }).extraMetadata).toEqual({ lfTestBuild: true });
  });
});


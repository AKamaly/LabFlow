import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { buildMenuTemplate } from '../menu';
import { addUpdateMenuItems, CHECK_FOR_UPDATES_ID, installKind, macArch, NOTICES_ID, TEST_FEED_ENV, updaterConfig } from './config';
import { DOWNLOAD_PREFIX, RELEASES_API } from './feed';

describe('when updates are on', () => {
  it('on in a normal packaged copy, from the project\'s GitHub releases', () => {
    expect(updaterConfig({ packaged: true, testBuild: false, runtime: false, env: {} })).toMatchObject({ enabled: true, releasesUrl: RELEASES_API, trustedPrefix: DOWNLOAD_PREFIX, testFeed: false });
    // A test feed in the environment is ignored by a normal packaged copy.
    expect(updaterConfig({ packaged: true, testBuild: false, runtime: false, env: { [TEST_FEED_ENV]: 'http://127.0.0.1:1/r.json' } })).toMatchObject({ releasesUrl: RELEASES_API, trustedPrefix: DOWNLOAD_PREFIX });
  });

  it('off in development, in LF_TEST_BUILD packages and in built LabFlow apps, unless a test feed is forced', () => {
    expect(updaterConfig({ packaged: false, testBuild: false, runtime: false, env: {} }).enabled).toBe(false);
    expect(updaterConfig({ packaged: true, testBuild: true, runtime: false, env: {} }).enabled).toBe(false);
    expect(updaterConfig({ packaged: true, testBuild: false, runtime: true, env: {} }).enabled).toBe(false);
    expect(updaterConfig({ packaged: true, testBuild: false, runtime: true, env: { [TEST_FEED_ENV]: 'http://x/r.json' } }).enabled).toBe(false);
    for (const c of [{ packaged: false, testBuild: false }, { packaged: true, testBuild: true }]) {
      expect(updaterConfig({ ...c, runtime: false, env: { [TEST_FEED_ENV]: 'http://127.0.0.1:9/r.json' } }))
        .toEqual({ enabled: true, releasesUrl: 'http://127.0.0.1:9/r.json', atomUrl: null, trustedPrefix: null, testFeed: true });
    }
    expect(updaterConfig({ packaged: false, testBuild: false, runtime: false, env: { [TEST_FEED_ENV]: 'file:///etc/passwd' } }).enabled).toBe(false);
  });

  it('installs with NSIS on Windows, the bundle swap on the Mac, the AppImage on Linux; a deb or a dev copy gets the page', () => {
    expect(installKind({ platform: 'win32', packaged: true })).toBe('nsis');
    expect(installKind({ platform: 'darwin', packaged: true })).toBe('mac');
    expect(installKind({ platform: 'linux', packaged: true, appImage: '/home/me/LabFlow.AppImage' })).toBe('appimage');
    expect(installKind({ platform: 'linux', packaged: true, packageType: 'deb' })).toBe('page');
    expect(installKind({ platform: 'linux', packaged: true })).toBe('page');
    expect(installKind({ platform: 'darwin', packaged: false })).toBe('page');
    expect(macArch('x64', true)).toBe('arm64');
    expect(macArch('x64', false)).toBe('x64');
    expect(macArch('arm64', false)).toBe('arm64');
  });
});

describe('update menu items', () => {
  const ids = (items: MenuItemConstructorOptions[] | undefined) => (items ?? []).map((i) => i.id ?? i.role ?? i.type);
  const sub = (t: MenuItemConstructorOptions[], i: number) => t[i]!.submenu as MenuItemConstructorOptions[];

  it('Mac: Check for Updates follows About in the LabFlow menu; Third-Party Notices ends Help', () => {
    const onCheck = vi.fn();
    const onNotices = vi.fn();
    const t = addUpdateMenuItems(buildMenuTemplate(), { platform: 'darwin', onCheck, onNotices });
    expect(ids(sub(t, 0)).slice(0, 3)).toEqual(['about', CHECK_FOR_UPDATES_ID, 'separator']);
    const help = sub(t, t.length - 1);
    expect(ids(help).slice(-2)).toEqual(['separator', NOTICES_ID]);
    expect(ids(help)).not.toContain(CHECK_FOR_UPDATES_ID);
    (sub(t, 0)[1]!.click as () => void)();
    (help.at(-1)!.click as () => void)();
    expect(onCheck).toHaveBeenCalledOnce();
    expect(onNotices).toHaveBeenCalledOnce();
    expect(sub(t, 0)[1]!.label).toBe('Check for Updates…');
  });

  it('Windows and Linux: both go in Help', () => {
    const t = addUpdateMenuItems(buildMenuTemplate(), { platform: 'win32', onCheck: () => undefined, onNotices: () => undefined });
    expect(ids(sub(t, t.length - 1)).slice(-3)).toEqual(['separator', CHECK_FOR_UPDATES_ID, NOTICES_ID]);
    expect(ids(sub(t, 0))).not.toContain(CHECK_FOR_UPDATES_ID);
  });
});

// When updates are on, where they come from, how this copy installs them, and the menu items. No Electron import, so
// it unit-tests as plain functions.
import type { MenuItemConstructorOptions } from 'electron';
import { t } from '../../shared/i18n';
import { DOWNLOAD_PREFIX, RELEASES_API, RELEASES_ATOM } from './feed';
import type { InstallKind } from './service';

/**
 * Dev and test builds only: a releases list in GitHub's REST shape (an http(s) URL). It turns updates on in a
 * development copy or an LF_TEST_BUILD package and accepts files from any host, for testing the flow end to end.
 * A normal packaged LabFlow ignores it.
 */
export const TEST_FEED_ENV = 'LABFLOW_UPDATE_FEED';

export interface UpdaterConfig {
  enabled: boolean;
  releasesUrl: string;
  atomUrl: string | null;
  trustedPrefix: string | null;
  /** True when a test feed is in use. */
  testFeed: boolean;
}

export function updaterConfig(o: { packaged: boolean; testBuild: boolean; runtime: boolean; env: Record<string, string | undefined> }): UpdaterConfig {
  const off: UpdaterConfig = { enabled: false, releasesUrl: RELEASES_API, atomUrl: RELEASES_ATOM, trustedPrefix: DOWNLOAD_PREFIX, testFeed: false };
  if (o.runtime) return off;   // a built LabFlow app (runtime mode) must never turn itself into LabFlow
  const feed = o.env[TEST_FEED_ENV];
  if (!o.packaged || o.testBuild) {
    if (feed && /^https?:\/\//.test(feed)) return { enabled: true, releasesUrl: feed, atomUrl: null, trustedPrefix: null, testFeed: true };
    return off;
  }
  return { ...off, enabled: true };
}

/**
 * How this copy installs: the NSIS installer on Windows, the AppImage on Linux, the bundle swap on the Mac. A deb
 * (resources/package-type says "deb"), any other Linux package, and an unpackaged copy open the release page.
 */
export function installKind(o: { platform: string; packaged: boolean; appImage?: string | undefined; packageType?: string | null }): InstallKind {
  if (!o.packaged) return 'page';
  if (o.platform === 'win32') return 'nsis';
  if (o.platform === 'darwin') return 'mac';
  if (o.platform === 'linux' && o.appImage && !o.packageType) return 'appimage';
  return 'page';
}

/** The arch whose Mac build to install: an arm64 Mac running the x64 build under Rosetta gets arm64. */
export function macArch(arch: string, rosetta: boolean): string {
  return arch === 'arm64' || rosetta ? 'arm64' : 'x64';
}

export const CHECK_FOR_UPDATES_ID = 'app.checkForUpdates';
export const NOTICES_ID = 'help.thirdPartyNotices';

/**
 * Adds Check for Updates (after About in the LabFlow menu on the Mac, in Help elsewhere) and Third-Party Notices
 * (in Help) to the application menu template.
 */
export function addUpdateMenuItems(template: MenuItemConstructorOptions[], o: { platform: string; onCheck(): void; onNotices(): void }): MenuItemConstructorOptions[] {
  const check: MenuItemConstructorOptions = { id: CHECK_FOR_UPDATES_ID, label: t('menu.checkForUpdates'), click: () => o.onCheck() };
  const notices: MenuItemConstructorOptions = { id: NOTICES_ID, label: t('menu.help.thirdPartyNotices'), click: () => o.onNotices() };
  const mac = o.platform === 'darwin';
  return template.map((top, i) => {
    const sub = Array.isArray(top.submenu) ? top.submenu : null;
    if (!sub) return top;
    if (mac && i === 0) {
      const about = sub.findIndex((x) => x.role === 'about');
      const at = about >= 0 ? about + 1 : 0;
      return { ...top, submenu: [...sub.slice(0, at), check, ...sub.slice(at)] };
    }
    if (top.role === 'help') {
      return { ...top, submenu: [...sub, { type: 'separator' }, ...(mac ? [] : [check]), notices] };
    }
    return top;
  });
}

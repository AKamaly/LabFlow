// Electron wiring for software updates. The logic is in service.ts (state), feed.ts (which release),
// mac.ts (the Mac install), config.ts (when it is on); this file connects them to the app, the menu and the window.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, net, shell, type MessageBoxOptions } from 'electron';
import { t } from '../../shared/i18n';
import { UPDATE_IPC, type UpdatePrefsInfo, type UpdateState } from '../../shared/update';
import { addMenuHook } from '../menu';
import type { SettingsStore } from '../settings';
import type { FetchLike } from './download';
import { feedFileFor } from './feed';
import { checkSwappable, fsWritable, prepareMacUpdate, swapCommand, SWAP_SCRIPT, type Exec } from './mac';
import { addUpdateMenuItems, installKind, macArch, updaterConfig } from './config';
import { autoCheckDue, loadPrefs, savePrefs, STARTUP_DELAY_MS } from './prefs';
import { UpdateService, type ElectronUpdaterLike } from './service';

const BUNDLE_ID = 'com.testflowinc.labflow';

/** True for a package built with LF_TEST_BUILD=1 (electron-builder.config.cjs adds lfTestBuild to package.json). */
export function isTestBuild(appPath: string): boolean {
  try {
    return JSON.parse(fs.readFileSync(join(appPath, 'package.json'), 'utf8')).lfTestBuild === true;
  } catch {
    return false;
  }
}

/** THIRD-PARTY-NOTICES.md: beside the app's resources when packaged, at the repo root in development. */
export function noticesPath(): string {
  return join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'THIRD-PARTY-NOTICES.md');
}

const execAsync: Exec = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
    resolve({ code, stdout: String(stdout), stderr: String(stderr || (err && !stdout ? err.message : '')) });
  });
});

const netFetch: FetchLike = (url, init) => net.fetch(url, { ...(init ?? {}), cache: 'no-store' }) as ReturnType<FetchLike>;

export interface UpdaterSetup {
  store: SettingsStore;
  getWindow(): BrowserWindow | null;
  rebuildMenu(): Promise<void>;
  runtime: boolean;
}

export function setupUpdater(o: UpdaterSetup): UpdateService | null {
  const cfg = updaterConfig({ packaged: app.isPackaged, testBuild: isTestBuild(app.getAppPath()), runtime: o.runtime, env: process.env });
  const log = (m: string) => console.log(`[update] ${m}`);
  const platform = process.platform;
  let packageType: string | null = null;
  try {
    packageType = fs.readFileSync(join(process.resourcesPath, 'package-type'), 'utf8').trim() || null;
  } catch {
    // Not a deb, rpm or pacman install.
  }
  const kind = installKind({ platform, packaged: app.isPackaged, appImage: process.env['APPIMAGE'], packageType });
  const arch = platform === 'darwin' ? macArch(process.arch, app.runningUnderARM64Translation) : process.arch;
  const broadcast = (s: UpdateState) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue;
      w.webContents.send(UPDATE_IPC.state, s);
      w.setProgressBar(s.s === 'downloading' ? Math.max(0.01, s.percent / 100) : -1);
    }
  };

  const service = cfg.enabled ? new UpdateService({
    currentVersion: app.getVersion(),
    feedFile: feedFileFor(platform, arch),
    kind,
    fetch: netFetch,
    releasesUrl: cfg.releasesUrl,
    atomUrl: cfg.atomUrl,
    trustedPrefix: cfg.trustedPrefix,
    emit: broadcast,
    openExternal: (url) => shell.openExternal(url),
    quit: () => app.quit(),
    log,
    electronUpdater: async () => {
      const imported = await import('electron-updater');
      // A CommonJS module: its exports are the named exports, or sit on default, depending on the loader.
      const m = ((imported as { NsisUpdater?: unknown }).NsisUpdater ? imported : (imported as unknown as { default: typeof imported }).default);
      const u = platform === 'win32' ? new m.NsisUpdater() : new m.AppImageUpdater();
      u.logger = { info: log, warn: log, error: log, debug: () => undefined };
      return u as unknown as ElectronUpdaterLike;
    },
    macSwappable: () => checkSwappable(process.execPath, fsWritable).ok,
    macPrepare: ({ info, base, onProgress }) => prepareMacUpdate({ info, base, onProgress, arch, bundleId: BUNDLE_ID,
      trustedPrefix: cfg.trustedPrefix, fetch: netFetch, exec: execAsync }),
    macSwap: (prepared) => {
      const where = checkSwappable(process.execPath, fsWritable);
      if (!where.ok) throw new Error(`cannot replace the app (${where.reason})`);
      const { script, args } = swapCommand({ pid: process.pid, target: where.target, newApp: prepared.app, workDir: prepared.workDir,
        logFile: join(app.getPath('logs'), 'update.log'), relaunch: true });
      fs.writeFileSync(script, SWAP_SCRIPT, { mode: 0o700 });
      spawn('/bin/bash', args, { detached: true, stdio: 'ignore' }).unref();
    },
  }) : null;

  const prefsInfo = async (): Promise<UpdatePrefsInfo> => ({ autoCheck: (await loadPrefs(o.store)).autoCheck, enabled: !!service, version: app.getVersion() });

  /** Help > Check for Updates, or Settings > Check Now: answers every outcome. */
  const manualCheck = async () => {
    const box = (opts: MessageBoxOptions) => {
      const w = o.getWindow();
      return w ? dialog.showMessageBox(w, opts) : dialog.showMessageBox(opts);
    };
    if (!service) {
      await box({ type: 'info', message: t('update.off'), detail: t('update.offDetail', { version: app.getVersion() }) });
      return;
    }
    const r = await service.check();
    if (r.kind === 'error') {
      await box({ type: 'warning', message: t('update.checkFailed'), detail: r.error });
    } else if (r.kind === 'none') {
      await box({ type: 'info', message: t('update.upToDate'), detail: t('update.upToDateDetail', { version: app.getVersion() }) });
    } else if (!o.getWindow()) {
      // No window to show the notice in (the Mac keeps running with every window closed).
      const a = await box({ type: 'info', message: t('update.available', { version: r.version }), buttons: [t('update.download'), t('update.later')], defaultId: 0, cancelId: 1 });
      if (a.response === 0) void service.download();
      else service.dismiss();
    }
  };

  ipcMain.handle(UPDATE_IPC.getState, () => service?.getState() ?? { s: 'idle' });
  ipcMain.handle(UPDATE_IPC.check, () => manualCheck());
  ipcMain.handle(UPDATE_IPC.download, () => service?.download());
  ipcMain.handle(UPDATE_IPC.install, () => service?.install());
  ipcMain.handle(UPDATE_IPC.dismiss, () => service?.dismiss());
  ipcMain.handle(UPDATE_IPC.getPrefs, () => prefsInfo());
  ipcMain.handle(UPDATE_IPC.setAutoCheck, async (_e, on: unknown) => {
    await savePrefs(o.store, { autoCheck: on === true });
    return prefsInfo();
  });

  addMenuHook((template) => addUpdateMenuItems(template, {
    platform,
    onCheck: () => void manualCheck(),
    onNotices: () => {
      const p = noticesPath();
      if (fs.existsSync(p)) void shell.openPath(p);
      else void dialog.showMessageBox({ type: 'info', message: t('update.noticesMissing') });
    },
  }));
  void o.rebuildMenu();

  if (service) {
    app.on('will-quit', () => {
      if (service.onWillQuit()) log('Installing the update after quit.');
    });
    // The automatic check: a minute after start, then every hour it is due (at most once a day).
    const autoCheck = async () => {
      const now = Date.now();
      if (!autoCheckDue(await loadPrefs(o.store), now)) return;
      await savePrefs(o.store, { lastCheck: now });
      const r = await service.check({ auto: true });
      if (r.kind === 'error') log(`Automatic check failed: ${r.error}`);
    };
    setTimeout(() => {
      void autoCheck().catch((e: unknown) => log(String(e)));
      setInterval(() => void autoCheck().catch((e: unknown) => log(String(e))), 60 * 60 * 1000).unref();
    }, STARTUP_DELAY_MS).unref();
  }
  return service;
}

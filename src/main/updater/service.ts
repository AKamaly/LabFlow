// The update state machine, with every platform part passed in, so it unit-tests without Electron.
//   check -> available (Download / Later) -> downloading -> ready (Restart to Update) -> quit -> install
// Windows (NSIS) and Linux AppImage install with electron-updater; the Mac with mac.ts; a deb install, a Mac app in a
// folder LabFlow cannot write, and development copies get the release page instead.
import { t } from '../../shared/i18n';
import type { UpdateMethod, UpdateState } from '../../shared/update';
import type { FetchLike } from './download';
import { DOWNLOAD_PREFIX, fileUrl, pickRelease, pickReleaseFromAtom, RELEASES_API, RELEASES_ATOM, type ReleaseChoice } from './feed';
import type { PreparedMacUpdate } from './mac';
import { isNewer } from './version';
import { parseUpdateYml, type UpdateInfo } from './yml';

/** How this copy installs an update. */
export type InstallKind = 'nsis' | 'appimage' | 'mac' | 'page';

/** The part of electron-updater's NsisUpdater / AppImageUpdater used here. */
export interface ElectronUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  setFeedURL(options: { provider: 'generic'; url: string; useMultipleRangeRequest?: boolean }): void;
  checkForUpdates(): Promise<{ isUpdateAvailable?: boolean; updateInfo: { version: string } } | null>;
  downloadUpdate(): Promise<unknown>;
  install(isSilent?: boolean, isForceRunAfter?: boolean): boolean;
  on(event: 'download-progress', cb: (p: { percent: number }) => void): unknown;
}

export interface UpdateServiceDeps {
  currentVersion: string;
  feedFile: string;
  kind: InstallKind;
  fetch: FetchLike;
  /** The releases list (GitHub REST shape). A test feed replaces it. */
  releasesUrl?: string;
  /** The Atom fallback; none for a test feed. */
  atomUrl?: string | null;
  /** Asset URLs must start with this; null for a test feed. */
  trustedPrefix?: string | null;
  emit(state: UpdateState): void;
  openExternal(url: string): Promise<void> | void;
  /** Asks the app to quit (the normal quit, with its Save prompts). */
  quit(): void;
  electronUpdater?(): Promise<ElectronUpdaterLike>;
  /** Mac: download, unpack and check. */
  macPrepare?(o: { info: UpdateInfo; base: string; onProgress(f: number): void }): Promise<PreparedMacUpdate>;
  /** Mac: start the detached swap script. Called while LabFlow quits. */
  macSwap?(prepared: PreparedMacUpdate): void;
  /** Mac: whether LabFlow may replace its own bundle (checked when an update is found). */
  macSwappable?(): boolean;
  log?(message: string): void;
}

export type CheckResult =
  | { kind: 'none' }
  | { kind: 'available'; version: string }
  | { kind: 'error'; error: string };

export class UpdateService {
  private state: UpdateState = { s: 'idle' };
  private release: ReleaseChoice | null = null;
  private info: UpdateInfo | null = null;
  private method: UpdateMethod = 'page';
  private updater: ElectronUpdaterLike | null = null;
  private mac: PreparedMacUpdate | null = null;
  private dismissed: string | null = null;
  private pendingInstall = false;
  /** The version downloaded and waiting for Restart to Update (kept when Later hides the notice). */
  private readyVersion: string | null = null;
  private checking: Promise<CheckResult> | null = null;

  constructor(private readonly d: UpdateServiceDeps) {}

  getState(): UpdateState {
    return this.state;
  }

  private set(s: UpdateState): void {
    this.state = s;
    this.d.emit(s);
  }

  private async getText(url: string, accept: string): Promise<string> {
    const res = await this.d.fetch(url, { headers: { Accept: accept } });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return res.text();
  }

  private async findRelease(): Promise<ReleaseChoice | null> {
    const trusted = this.d.trustedPrefix === undefined ? DOWNLOAD_PREFIX : this.d.trustedPrefix;
    const pick = { current: this.d.currentVersion, feedFile: this.d.feedFile, trustedPrefix: trusted };
    try {
      return pickRelease(JSON.parse(await this.getText(this.d.releasesUrl ?? RELEASES_API, 'application/vnd.github+json')), pick);
    } catch (e) {
      const atom = this.d.atomUrl === undefined ? RELEASES_ATOM : this.d.atomUrl;
      if (!atom) throw e;
      this.d.log?.(`Releases list failed (${e instanceof Error ? e.message : String(e)}); trying the Atom feed.`);
      return pickReleaseFromAtom(await this.getText(atom, 'application/atom+xml'), pick);
    }
  }

  /**
   * Looks for a newer release. `auto` checks do not bring back a version the user dismissed with Later in this
   * session. Never throws: failures come back as { kind: 'error' }.
   */
  check(o: { auto?: boolean } = {}): Promise<CheckResult> {
    if (this.checking) return this.checking;
    if (this.state.s === 'downloading') return Promise.resolve({ kind: 'available', version: this.state.version });
    if (this.readyVersion) {
      if (!o.auto) this.set({ s: 'ready', version: this.readyVersion });
      return Promise.resolve({ kind: 'available', version: this.readyVersion });
    }
    this.checking = this.doCheck(!!o.auto).finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async doCheck(auto: boolean): Promise<CheckResult> {
    const before = this.state;
    this.set({ s: 'checking' });
    try {
      const rel = await this.findRelease();
      if (!rel) {
        this.set({ s: 'idle' });
        return { kind: 'none' };
      }
      const trusted = this.d.trustedPrefix === undefined ? DOWNLOAD_PREFIX : this.d.trustedPrefix;
      const info = parseUpdateYml(await this.getText(fileUrl(rel.base, this.d.feedFile, trusted), 'text/yaml, */*'));
      if (!isNewer(info.version, this.d.currentVersion)) {
        this.set({ s: 'idle' });
        return { kind: 'none' };
      }
      this.release = rel;
      this.info = info;
      this.method = this.d.kind === 'page' || (this.d.kind === 'mac' && this.d.macSwappable && !this.d.macSwappable()) ? 'page' : 'install';
      if (auto && this.dismissed === info.version) this.set({ s: 'idle' });
      else this.set({ s: 'available', version: info.version, method: this.method });
      return { kind: 'available', version: info.version };
    } catch (e) {
      this.set(before.s === 'checking' ? { s: 'idle' } : before);
      return { kind: 'error', error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Download, or open the release page when this copy cannot install. */
  async download(): Promise<void> {
    const rel = this.release;
    const info = this.info;
    if (!rel || !info || this.state.s === 'downloading' || this.readyVersion) return;
    if (this.method === 'page') {
      this.dismissed = info.version;
      this.set({ s: 'idle' });
      await this.d.openExternal(rel.page);
      return;
    }
    const version = info.version;
    this.set({ s: 'downloading', version, percent: 0 });
    const progress = (f: number) => this.progress(f);
    try {
      if (this.d.kind === 'mac') {
        if (!this.d.macPrepare) throw new Error('no Mac installer');
        this.mac = await this.d.macPrepare({ info, base: rel.base, onProgress: progress });
      } else {
        if (!this.d.electronUpdater) throw new Error('no installer');
        let u = this.updater;
        if (!u) {
          u = this.updater = await this.d.electronUpdater();
          u.autoDownload = false;
          u.autoInstallOnAppQuit = false;   // installs only after Restart to Update
          u.on('download-progress', (p) => this.progress((Number(p.percent) || 0) / 100));
        }
        // The release LabFlow picked (pre-release or not): electron-updater reads its feed file from that folder.
        // GitHub's file host does not answer multi-range requests.
        u.setFeedURL({ provider: 'generic', url: rel.base, useMultipleRangeRequest: false });
        const r = await u.checkForUpdates();
        if (!r || r.isUpdateAvailable === false || r.updateInfo.version !== version) throw new Error(t('update.notOffered'));
        await u.downloadUpdate();
      }
      this.readyVersion = version;
      this.set({ s: 'ready', version });
    } catch (e) {
      this.d.log?.(`Update download failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
      this.set({ s: 'failed', version, error: e instanceof Error ? e.message : String(e) });
    }
  }

  private progress(f: number): void {
    const percent = Math.max(0, Math.min(100, Math.floor(f * 100)));
    if (this.state.s === 'downloading' && percent !== this.state.percent) this.set({ s: 'downloading', version: this.state.version, percent });
  }

  /** Later: hides the notice. A downloaded update stays ready; Check for Updates shows it again. */
  dismiss(): void {
    if (this.state.s === 'downloading') return;
    if (this.state.s === 'available' || this.state.s === 'failed' || this.state.s === 'ready') this.dismissed = this.state.version;
    this.set({ s: 'idle' });
  }

  /** Restart to Update: quit normally; the install starts once LabFlow really quits (onWillQuit). */
  install(): void {
    if (!this.readyVersion) return;
    this.pendingInstall = true;
    this.d.quit();
  }

  /** Called from the app's will-quit event. Runs the installer or the swap script, detached, once. */
  onWillQuit(): boolean {
    if (!this.pendingInstall) return false;
    this.pendingInstall = false;
    try {
      if (this.d.kind === 'mac' && this.mac && this.d.macSwap) {
        this.d.macSwap(this.mac);
        return true;
      }
      if (this.updater) return this.updater.install(true, true);   // silent, then start the new version
    } catch (e) {
      this.d.log?.(`Update install failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    return false;
  }
}

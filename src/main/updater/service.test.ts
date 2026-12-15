// The update state machine with fake releases, a fake electron-updater and a fake Mac installer.
import { describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '../../shared/update';
import type { FetchLike } from './download';
import { DOWNLOAD_PREFIX, RELEASES_API, RELEASES_ATOM } from './feed';
import { UpdateService, type ElectronUpdaterLike, type InstallKind, type UpdateServiceDeps } from './service';

const yml = (v: string) => `version: ${v}\nfiles:\n  - url: LabFlow-Setup-${v}-x64.exe\n    sha512: abc\n    size: 10\npath: LabFlow-Setup-${v}-x64.exe\nsha512: abc\n`;
const release = (tag: string, prerelease = false) => ({ tag_name: tag, draft: false, prerelease, html_url: '',
  assets: [{ name: 'latest.yml', browser_download_url: `${DOWNLOAD_PREFIX}${tag}/latest.yml` }] });

function web(routes: Record<string, { status?: number; body: string }>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const r = routes[url] ?? { status: 404, body: 'not found' };
    return new Response(r.body, { status: r.status ?? 200 }) as unknown as Awaited<ReturnType<FetchLike>>;
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}

function fakeUpdater(version: string) {
  let progress: ((p: { percent: number }) => void) | null = null;
  const u: ElectronUpdaterLike & { feed?: unknown; installed?: [boolean?, boolean?] } = {
    autoDownload: true, autoInstallOnAppQuit: true,
    setFeedURL: (o) => { u.feed = o; },
    checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version } }),
    downloadUpdate: async () => { progress?.({ percent: 50 }); progress?.({ percent: 100 }); },
    install: (s, r) => { u.installed = [s, r]; return true; },
    on: (_e, cb) => { progress = cb; },
  };
  return u;
}

function make(o: { kind?: InstallKind; current?: string; routes?: Record<string, { status?: number; body: string }>; extra?: Partial<UpdateServiceDeps> } = {}) {
  const states: UpdateState[] = [];
  const opened: string[] = [];
  const quit = vi.fn();
  const fetch = web(o.routes ?? {
    [RELEASES_API]: { body: JSON.stringify([release('v1.2.0', true), release('v1.1.0')]) },
    [`${DOWNLOAD_PREFIX}v1.2.0/latest.yml`]: { body: yml('1.2.0') },
  });
  const updater = fakeUpdater('1.2.0');
  const svc = new UpdateService({
    currentVersion: o.current ?? '1.1.0', feedFile: 'latest.yml', kind: o.kind ?? 'nsis', fetch,
    emit: (s) => states.push(s), openExternal: (u) => void opened.push(u), quit,
    electronUpdater: async () => updater, ...o.extra,
  });
  return { svc, states, opened, quit, fetch, updater };
}

describe('update service', () => {
  it('finds a newer release (marked pre-release on GitHub) and offers it with Download', async () => {
    const { svc, states } = make();
    expect(await svc.check()).toEqual({ kind: 'available', version: '1.2.0' });
    expect(states).toEqual([{ s: 'checking' }, { s: 'available', version: '1.2.0', method: 'install' }]);
  });

  it('says up to date when nothing is newer, and reports a failed check without throwing', async () => {
    expect(await make({ current: '1.2.0' }).svc.check()).toEqual({ kind: 'none' });
    const broken = make({ routes: { [RELEASES_API]: { status: 500, body: '' }, [RELEASES_ATOM]: { status: 500, body: '' } } });
    expect(await broken.svc.check()).toEqual({ kind: 'error', error: 'HTTP 500' });
    expect(broken.svc.getState()).toEqual({ s: 'idle' });
  });

  it('falls back to the Atom feed when the API refuses (rate limit)', async () => {
    const atom = '<feed><entry><link href="https://github.com/AKamaly/LabFlow/releases/tag/v1.2.0"/></entry></feed>';
    const { svc, fetch } = make({ routes: { [RELEASES_API]: { status: 403, body: '{"message":"API rate limit exceeded"}' },
      [RELEASES_ATOM]: { body: atom }, [`${DOWNLOAD_PREFIX}v1.2.0/latest.yml`]: { body: yml('1.2.0') } } });
    expect(await svc.check()).toEqual({ kind: 'available', version: '1.2.0' });
    expect(fetch.calls).toEqual([RELEASES_API, RELEASES_ATOM, `${DOWNLOAD_PREFIX}v1.2.0/latest.yml`]);
  });

  it('Windows: downloads with electron-updater from the chosen release, then Restart quits and installs on quit', async () => {
    const { svc, states, quit, updater } = make();
    await svc.check();
    await svc.download();
    expect(updater.feed).toEqual({ provider: 'generic', url: `${DOWNLOAD_PREFIX}v1.2.0/`, useMultipleRangeRequest: false });
    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(states.slice(2)).toEqual([
      { s: 'downloading', version: '1.2.0', percent: 0 }, { s: 'downloading', version: '1.2.0', percent: 50 },
      { s: 'downloading', version: '1.2.0', percent: 100 }, { s: 'ready', version: '1.2.0' },
    ]);
    expect(svc.onWillQuit()).toBe(false);   // a quit without Restart to Update installs nothing
    expect(updater.installed).toBeUndefined();
    svc.install();
    expect(quit).toHaveBeenCalledOnce();
    expect(svc.onWillQuit()).toBe(true);
    expect(updater.installed).toEqual([true, true]);
  });

  it('Mac: prepares the bundle and starts the swap only when LabFlow quits after Restart to Update', async () => {
    const prepared = { app: '/t/w/app/LabFlow.app', workDir: '/t/w', version: '1.2.0' };
    const macPrepare = vi.fn(async (o: { onProgress(f: number): void }) => { o.onProgress(0.5); return prepared; });
    const macSwap = vi.fn();
    const { svc, states } = make({ kind: 'mac', extra: { macPrepare, macSwap, macSwappable: () => true } });
    await svc.check();
    expect(states.at(-1)).toEqual({ s: 'available', version: '1.2.0', method: 'install' });
    await svc.download();
    expect(macPrepare).toHaveBeenCalledOnce();
    expect(states.at(-1)).toEqual({ s: 'ready', version: '1.2.0' });
    expect(macSwap).not.toHaveBeenCalled();
    svc.install();
    svc.onWillQuit();
    expect(macSwap).toHaveBeenCalledWith(prepared);
  });

  it('Mac in a folder LabFlow cannot write, a deb, or a dev copy: Download opens the release page', async () => {
    const mac = make({ kind: 'mac', extra: { macSwappable: () => false, macPrepare: vi.fn() } });
    await mac.svc.check();
    expect(mac.states.at(-1)).toEqual({ s: 'available', version: '1.2.0', method: 'page' });
    await mac.svc.download();
    expect(mac.opened).toEqual(['https://github.com/AKamaly/LabFlow/releases/tag/v1.2.0']);
    expect(mac.svc.getState()).toEqual({ s: 'idle' });
    const deb = make({ kind: 'page' });
    await deb.svc.check();
    await deb.svc.download();
    expect(deb.opened).toHaveLength(1);
  });

  it('a failed download shows the error and can be tried again', async () => {
    const { svc, states, updater } = make();
    updater.downloadUpdate = async () => { throw new Error('network went away'); };
    await svc.check();
    await svc.download();
    expect(states.at(-1)).toEqual({ s: 'failed', version: '1.2.0', error: 'network went away' });
    updater.downloadUpdate = async () => undefined;
    await svc.download();
    expect(states.at(-1)).toEqual({ s: 'ready', version: '1.2.0' });
  });

  it('Later hides the notice; the automatic check does not bring the same version back, a manual check does', async () => {
    const { svc, states } = make();
    await svc.check({ auto: true });
    svc.dismiss();
    expect(states.at(-1)).toEqual({ s: 'idle' });
    await svc.check({ auto: true });
    expect(states.at(-1)).toEqual({ s: 'idle' });
    await svc.check();
    expect(states.at(-1)).toEqual({ s: 'available', version: '1.2.0', method: 'install' });
  });

  it('a downloaded update stays ready after Later; Check for Updates shows Restart to Update again', async () => {
    const { svc, states, fetch } = make();
    await svc.check();
    await svc.download();
    svc.dismiss();
    expect(states.at(-1)).toEqual({ s: 'idle' });
    const calls = fetch.calls.length;
    expect(await svc.check()).toEqual({ kind: 'available', version: '1.2.0' });
    expect(states.at(-1)).toEqual({ s: 'ready', version: '1.2.0' });
    expect(fetch.calls.length).toBe(calls);   // no new network check
  });

  it('ignores a feed whose version is not newer (a stale latest.yml)', async () => {
    const { svc } = make({ routes: {
      [RELEASES_API]: { body: JSON.stringify([release('v1.2.0')]) },
      [`${DOWNLOAD_PREFIX}v1.2.0/latest.yml`]: { body: yml('1.1.0') },
    } });
    expect(await svc.check()).toEqual({ kind: 'none' });
  });
});

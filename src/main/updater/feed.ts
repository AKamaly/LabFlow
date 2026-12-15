// Which GitHub release to offer. LabFlow reads the releases list itself instead of GitHub's "latest release", so a
// release marked pre-release on GitHub is offered too (v0.1.0 was one). Drafts are never offered (GitHub does not
// list them without a token). Only a version newer than the running one counts, by semantic version order. A
// version with a pre-release part (1.2.0-beta.1) is offered only to a copy that itself runs a pre-release.
import { isNewer, isPrerelease } from './version';
import type { UpdateFile, UpdateInfo } from './yml';

export const UPDATE_OWNER = 'AKamaly';
export const UPDATE_REPO = 'LabFlow';
export const RELEASES_API = `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}/releases?per_page=30`;
/** No rate limit on the Atom feed; used when the API refuses (60 calls an hour without a token). */
export const RELEASES_ATOM = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases.atom`;
/** Every file LabFlow downloads in a real (not test) feed starts with this. */
export const DOWNLOAD_PREFIX = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/download/`;

export function releasePageUrl(tag: string): string {
  return `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/tag/${encodeURIComponent(tag)}`;
}

export function downloadBaseUrl(tag: string): string {
  return `${DOWNLOAD_PREFIX}${encodeURIComponent(tag)}/`;
}

/** The update feed file electron-builder writes for this platform and arch. */
export function feedFileFor(platform: string, arch: string): string {
  if (platform === 'darwin') return 'latest-mac.yml';
  if (platform === 'linux') return arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`;
  return arch === 'x64' || arch === 'ia32' ? 'latest.yml' : `latest-${arch}.yml`;
}

export interface ReleaseChoice {
  tag: string;
  version: string;
  /** GitHub's pre-release mark (not the version's). */
  githubPrerelease: boolean;
  /** The folder the release's files are downloaded from, ending in "/". */
  base: string;
  /** The release's page, for "Open Download Page". */
  page: string;
}

export interface PickOptions {
  current: string;
  feedFile: string;
  /** Asset URLs must start with this; null accepts any http(s) URL (a test feed). */
  trustedPrefix: string | null;
}

function urlOk(url: string, trustedPrefix: string | null): boolean {
  if (trustedPrefix !== null) return url.startsWith(trustedPrefix);
  return /^https?:\/\//.test(url);
}

function wanted(version: string, current: string): boolean {
  return isNewer(version, current) && (!isPrerelease(version) || isPrerelease(current));
}

/** The newest offerable release in a GitHub REST `GET /repos/{owner}/{repo}/releases` answer, or null. */
export function pickRelease(json: unknown, o: PickOptions): ReleaseChoice | null {
  if (!Array.isArray(json)) throw new Error('The releases list is not a list.');
  let best: ReleaseChoice | null = null;
  for (const r of json as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object' || r.draft === true) continue;
    const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
    const version = tag.replace(/^v/, '');
    if (!wanted(version, o.current)) continue;
    const assets = Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : [];
    const feed = assets.find((a) => a && a.name === o.feedFile && typeof a.browser_download_url === 'string');
    if (!feed) continue;   // a release still being built, or one without a build for this platform
    const url = String(feed.browser_download_url);
    if (!urlOk(url, o.trustedPrefix)) continue;
    if (best && !isNewer(version, best.version)) continue;
    best = {
      tag, version, githubPrerelease: r.prerelease === true,
      base: url.slice(0, url.lastIndexOf('/') + 1),
      page: o.trustedPrefix === null && typeof r.html_url === 'string' ? r.html_url : releasePageUrl(tag),
    };
  }
  return best;
}

/** The same from GitHub's releases Atom feed, which lists tags only (no files, no pre-release mark). */
export function pickReleaseFromAtom(xml: string, o: Pick<PickOptions, 'current'>): ReleaseChoice | null {
  let best: ReleaseChoice | null = null;
  for (const m of String(xml).matchAll(/<link[^>]*href="[^"]*\/releases\/tag\/([^"/]+)"/g)) {
    const tag = decodeURIComponent(m[1]!);
    const version = tag.replace(/^v/, '');
    if (!wanted(version, o.current) || (best && !isNewer(version, best.version))) continue;
    best = { tag, version, githubPrerelease: false, base: downloadBaseUrl(tag), page: releasePageUrl(tag) };
  }
  return best;
}

/**
 * The Mac zip for this arch, as electron-updater's MacUpdater picks it: arm64 files have "arm64" in the name, x64
 * files do not. An arm64 Mac running the x64 build (Rosetta) asks for arm64.
 */
export function pickMacZip(info: UpdateInfo, arch: string): UpdateFile | null {
  const zips = info.files.filter((f) => f.url.endsWith('.zip'));
  const isArm = (f: UpdateFile) => f.url.includes('arm64');
  if (arch === 'arm64') return zips.find(isArm) ?? null;
  return zips.find((f) => !isArm(f) && !f.url.includes('universal')) ?? zips.find((f) => f.url.includes('universal')) ?? null;
}

/** An absolute URL for a file named in the feed, resolved against the release folder and checked. */
export function fileUrl(base: string, name: string, trustedPrefix: string | null): string {
  const url = new URL(name.replace(/ /g, '-'), base).href;
  if (!urlOk(url, trustedPrefix)) throw new Error(`Refused to download ${url}.`);
  return url;
}

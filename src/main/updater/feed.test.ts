import { describe, expect, it } from 'vitest';
import { DOWNLOAD_PREFIX, feedFileFor, fileUrl, pickMacZip, pickRelease, pickReleaseFromAtom, releasePageUrl } from './feed';
import { parseUpdateYml } from './yml';

const dl = (tag: string, name: string) => `${DOWNLOAD_PREFIX}${tag}/${name}`;
const rel = (tag: string, o: { draft?: boolean; prerelease?: boolean; assets?: string[] } = {}) => ({
  tag_name: tag, draft: !!o.draft, prerelease: !!o.prerelease, html_url: `https://github.com/AKamaly/LabFlow/releases/tag/${tag}`,
  assets: (o.assets ?? ['latest.yml', 'latest-mac.yml', 'latest-linux.yml']).map((name) => ({ name, browser_download_url: dl(tag, name) })),
});
const pick = (json: unknown, current = '1.1.0', feedFile = 'latest-mac.yml') => pickRelease(json, { current, feedFile, trustedPrefix: DOWNLOAD_PREFIX });

describe('which release to offer', () => {
  it('offers the newest version newer than the running one, whether GitHub marks it latest or pre-release', () => {
    const r = pick([rel('v1.1.0'), rel('v1.3.0', { prerelease: true }), rel('v1.2.0'), rel('v0.1.0', { prerelease: true })]);
    expect(r).toEqual({ tag: 'v1.3.0', version: '1.3.0', githubPrerelease: true, base: `${DOWNLOAD_PREFIX}v1.3.0/`, page: releasePageUrl('v1.3.0') });
    expect(pick([rel('v1.2.0')])?.githubPrerelease).toBe(false);
  });

  it('offers nothing when the newest release is the running one or older', () => {
    expect(pick([rel('v1.1.0'), rel('v1.0.0')])).toBeNull();
    expect(pick([])).toBeNull();
  });

  it('never offers a draft, a release without this platform\'s feed, or a tag that is not a version', () => {
    expect(pick([rel('v2.0.0', { draft: true }), rel('v1.9.0', { assets: ['latest.yml'] }), rel('nightly'), rel('v1.2.0')])?.version).toBe('1.2.0');
    expect(pick([rel('v1.9.0', { assets: ['latest-linux.yml'] })], '1.1.0', 'latest.yml')).toBeNull();
  });

  it('offers a version with a pre-release part only to a copy that runs a pre-release', () => {
    expect(pick([rel('v1.2.0-beta.1')])).toBeNull();
    expect(pick([rel('v1.2.0-beta.2'), rel('v1.2.0-beta.1')], '1.2.0-beta.1')?.version).toBe('1.2.0-beta.2');
    expect(pick([rel('v1.2.0'), rel('v1.2.0-beta.2')], '1.2.0-beta.1')?.version).toBe('1.2.0');
  });

  it('refuses feed files from anywhere but the project\'s release downloads', () => {
    const evil = { ...rel('v9.0.0'), assets: [{ name: 'latest-mac.yml', browser_download_url: 'https://example.com/latest-mac.yml' }] };
    expect(pick([evil, rel('v1.2.0')])?.version).toBe('1.2.0');
    // A test feed (trustedPrefix null) accepts its own host and uses the release's own page.
    const local = { ...rel('v9.0.0'), html_url: 'http://127.0.0.1:9/page', assets: [{ name: 'latest-mac.yml', browser_download_url: 'http://127.0.0.1:9/r/latest-mac.yml' }] };
    expect(pickRelease([local], { current: '1.1.0', feedFile: 'latest-mac.yml', trustedPrefix: null })).toMatchObject({ base: 'http://127.0.0.1:9/r/', page: 'http://127.0.0.1:9/page' });
    expect(() => pickRelease({ message: 'API rate limit exceeded' }, { current: '1.1.0', feedFile: 'latest.yml', trustedPrefix: null })).toThrow(/not a list/);
  });

  it('reads the Atom feed when the API is not available', () => {
    const atom = `<?xml version="1.0"?><feed><entry><link rel="alternate" type="text/html" href="https://github.com/AKamaly/LabFlow/releases/tag/v1.2.0"/></entry>
      <entry><link rel="alternate" type="text/html" href="https://github.com/AKamaly/LabFlow/releases/tag/v1.4.0-rc.1"/></entry>
      <entry><link rel="alternate" type="text/html" href="https://github.com/AKamaly/LabFlow/releases/tag/v1.3.0"/></entry></feed>`;
    expect(pickReleaseFromAtom(atom, { current: '1.1.0' })).toEqual({ tag: 'v1.3.0', version: '1.3.0', githubPrerelease: false,
      base: `${DOWNLOAD_PREFIX}v1.3.0/`, page: releasePageUrl('v1.3.0') });
    expect(pickReleaseFromAtom(atom, { current: '1.3.0' })).toBeNull();
  });

  it('names the feed file electron-builder writes for each platform', () => {
    expect(feedFileFor('win32', 'x64')).toBe('latest.yml');
    expect(feedFileFor('darwin', 'arm64')).toBe('latest-mac.yml');
    expect(feedFileFor('darwin', 'x64')).toBe('latest-mac.yml');
    expect(feedFileFor('linux', 'x64')).toBe('latest-linux.yml');
    expect(feedFileFor('linux', 'arm64')).toBe('latest-linux-arm64.yml');
  });

  it('picks the Mac zip for the arch, as MacUpdater does', () => {
    const info = parseUpdateYml(`version: 1.1.0
files:
  - url: LabFlow-1.1.0-arm64-mac.zip
    sha512: a
  - url: LabFlow-1.1.0-arm64.dmg
    sha512: b
  - url: LabFlow-1.1.0-mac.zip
    sha512: c
  - url: LabFlow-1.1.0.dmg
    sha512: d
`);
    expect(pickMacZip(info, 'arm64')?.url).toBe('LabFlow-1.1.0-arm64-mac.zip');
    expect(pickMacZip(info, 'x64')?.url).toBe('LabFlow-1.1.0-mac.zip');
    expect(pickMacZip({ ...info, files: info.files.filter((f) => !f.url.includes('arm64')) }, 'arm64')).toBeNull();
  });

  it('resolves file names against the release folder and refuses other hosts', () => {
    expect(fileUrl(`${DOWNLOAD_PREFIX}v1.1.0/`, 'LabFlow-1.1.0-mac.zip', DOWNLOAD_PREFIX)).toBe(dl('v1.1.0', 'LabFlow-1.1.0-mac.zip'));
    expect(() => fileUrl(`${DOWNLOAD_PREFIX}v1.1.0/`, 'https://example.com/x.zip', DOWNLOAD_PREFIX)).toThrow(/Refused/);
    expect(() => fileUrl(`${DOWNLOAD_PREFIX}v1.1.0/`, '../../../../evil/x.zip', DOWNLOAD_PREFIX)).toThrow(/Refused/);
  });
});

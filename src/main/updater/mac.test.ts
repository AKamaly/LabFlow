// The Mac update path without touching a real app: bundle checks, the swap script run against fake bundles in a
// temp folder (no relaunch), and the prepare step with a fake download and fake system tools.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetchLike } from './download';
import { checkSwappable, macBundleOf, prepareMacUpdate, swapCommand, SWAP_SCRIPT, type Exec } from './mac';
import { parseUpdateYml } from './yml';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(join(os.tmpdir(), 'lf-upd-mac-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('Mac update: where the app is', () => {
  it('finds the bundle of the running executable', () => {
    expect(macBundleOf('/Applications/LabFlow.app/Contents/MacOS/LabFlow')).toBe('/Applications/LabFlow.app');
    expect(macBundleOf('/Users/me/Apps/My Lab/LabFlow.app/Contents/MacOS/LabFlow')).toBe('/Users/me/Apps/My Lab/LabFlow.app');
    expect(macBundleOf('/repo/node_modules/electron/dist/Electron.app/Contents/Resources/x')).toBeNull();
    expect(macBundleOf('/usr/local/bin/labflow')).toBeNull();
  });

  it('swaps only a bundle in a writable folder; otherwise says why (the release page is offered instead)', () => {
    const exe = (p: string) => `${p}/Contents/MacOS/LabFlow`;
    expect(checkSwappable(exe('/Applications/LabFlow.app'), () => true)).toEqual({ ok: true, target: '/Applications/LabFlow.app' });
    expect(checkSwappable(exe('/Applications/LabFlow.app'), (p) => p !== '/Applications')).toEqual({ ok: false, reason: 'not-writable' });
    expect(checkSwappable(exe('/Applications/LabFlow.app'), (p) => p !== '/Applications/LabFlow.app')).toEqual({ ok: false, reason: 'not-writable' });
    expect(checkSwappable(exe('/private/var/folders/x/AppTranslocation/ABC/d/LabFlow.app'), () => true)).toEqual({ ok: false, reason: 'translocated' });
    expect(checkSwappable(exe('/Volumes/LabFlow/LabFlow.app'), () => false)).toEqual({ ok: false, reason: 'disk-image' });
    expect(checkSwappable('/usr/bin/node', () => true)).toEqual({ ok: false, reason: 'not-bundle' });
  });
});

describe('Mac update: the swap script', () => {
  it('passes every path as an argument, never inside the script text', () => {
    const c = swapCommand({ pid: 123, target: "/Apps/It's \"Lab\".app", newApp: '/t/w/app/LabFlow.app', workDir: '/t/w', logFile: '/l/update.log', relaunch: true });
    expect(c).toEqual({ script: '/t/w/swap.sh', args: ['/t/w/swap.sh', '123', "/Apps/It's \"Lab\".app", '/t/w/app/LabFlow.app', '/t/w', '/l/update.log', '1'] });
    expect(SWAP_SCRIPT.startsWith('#!/bin/bash\n')).toBe(true);
    expect(SWAP_SCRIPT).toContain('kill -0 "$PID"');
    expect(SWAP_SCRIPT).toContain('/usr/bin/xattr -dr com.apple.quarantine "$TARGET"');
    expect(SWAP_SCRIPT).not.toMatch(/\/Applications|LabFlow\.app/);
  });

  const runScript = (o: { target: string; newApp: string; workDir: string; log: string }) => {
    const { script, args } = swapCommand({ pid: 2 ** 22 + 12345, target: o.target, newApp: o.newApp, workDir: o.workDir, logFile: o.log, relaunch: false });
    fs.writeFileSync(script, SWAP_SCRIPT, { mode: 0o700 });
    try {
      execFileSync('/bin/bash', args, { stdio: 'pipe' });
      return 0;
    } catch (e) {
      return (e as { status?: number }).status ?? 1;
    }
  };

  it.skipIf(process.platform === 'win32')('replaces the old bundle with the new one and cleans up (fake bundles, no relaunch)', () => {
    const root = tmp();
    const apps = join(root, 'Apps With Space');
    const target = join(apps, 'LabFlow.app');
    fs.mkdirSync(join(target, 'Contents'), { recursive: true });
    fs.writeFileSync(join(target, 'Contents', 'v'), 'old');
    const work = join(root, 'work');
    const newApp = join(work, 'app', 'LabFlow.app');
    fs.mkdirSync(join(newApp, 'Contents'), { recursive: true });
    fs.writeFileSync(join(newApp, 'Contents', 'v'), 'new');
    const log = join(root, 'update.log');
    expect(runScript({ target, newApp, workDir: work, log })).toBe(0);
    expect(fs.readFileSync(join(target, 'Contents', 'v'), 'utf8')).toBe('new');
    expect(fs.readdirSync(apps)).toEqual(['LabFlow.app']);   // no staging or backup left
    expect(fs.existsSync(work)).toBe(false);
    expect(fs.readFileSync(log, 'utf8')).toContain('Updated');
  });

  it.skipIf(process.platform === 'win32')('keeps the old bundle when the new one is missing', () => {
    const root = tmp();
    const target = join(root, 'LabFlow.app');
    fs.mkdirSync(target);
    fs.writeFileSync(join(target, 'v'), 'old');
    const work = join(root, 'work');
    fs.mkdirSync(work);
    expect(runScript({ target, newApp: join(work, 'missing.app'), workDir: work, log: join(root, 'update.log') })).toBe(1);
    expect(fs.readFileSync(join(target, 'v'), 'utf8')).toBe('old');
    expect(fs.readdirSync(root).sort()).toEqual(['LabFlow.app', 'update.log', 'work']);
  });
});

describe('Mac update: prepare (download, unpack, check)', () => {
  const zipBytes = Buffer.from('pretend zip');
  const sha = createHash('sha512').update(zipBytes).digest('base64');
  const info = parseUpdateYml(`version: 1.2.0\nfiles:\n  - url: LabFlow-1.2.0-arm64-mac.zip\n    sha512: ${sha}\n    size: ${zipBytes.length}\n  - url: LabFlow-1.2.0-mac.zip\n    sha512: x\n`);
  const fetched: string[] = [];
  const fetch: FetchLike = async (url) => {
    fetched.push(url);
    return new Response(new Uint8Array(zipBytes)) as unknown as Awaited<ReturnType<FetchLike>>;
  };
  /** Fake ditto, plutil, xattr and codesign. */
  const tools = (o: { id?: string; version?: string; codesign?: number } = {}) => {
    const calls: string[] = [];
    const exec: Exec = async (cmd, args) => {
      calls.push(`${cmd} ${args.join(' ')}`);
      if (cmd.endsWith('ditto')) {
        fs.mkdirSync(join(args[3]!, 'LabFlow.app', 'Contents'), { recursive: true });
        return { code: 0, stdout: '', stderr: '' };
      }
      if (cmd.endsWith('plutil')) return { code: 0, stdout: args[1] === 'CFBundleIdentifier' ? (o.id ?? 'com.testflowinc.labflow') : (o.version ?? '1.2.0'), stderr: '' };
      if (cmd.endsWith('codesign')) return { code: o.codesign ?? 0, stdout: '', stderr: o.codesign ? 'invalid signature' : '' };
      return { code: 0, stdout: '', stderr: '' };
    };
    return { exec, calls };
  };
  const base = 'https://github.com/AKamaly/LabFlow/releases/download/v1.2.0/';
  const prefix = 'https://github.com/AKamaly/LabFlow/releases/download/';

  it('downloads the arm64 zip, unpacks it with ditto, clears quarantine and checks id, version and signature', async () => {
    const t = tools();
    const p = await prepareMacUpdate({ info, base, trustedPrefix: prefix, arch: 'arm64', bundleId: 'com.testflowinc.labflow', fetch, exec: t.exec, tmp: tmp() });
    expect(fetched.at(-1)).toBe(`${base}LabFlow-1.2.0-arm64-mac.zip`);
    expect(p.app).toBe(join(p.workDir, 'app', 'LabFlow.app'));
    expect(p.version).toBe('1.2.0');
    expect(t.calls[0]).toMatch(/^\/usr\/bin\/ditto -x -k .*update\.zip .*app$/);
    expect(t.calls).toContain(`/usr/bin/xattr -dr com.apple.quarantine ${p.app}`);
    expect(t.calls.at(-1)).toBe(`/usr/bin/codesign --verify --deep --strict ${p.app}`);
    expect(fs.existsSync(join(p.workDir, 'update.zip'))).toBe(false);   // the zip is removed once unpacked
  });

  it('refuses another app, another version, or a broken signature, and removes its work folder', async () => {
    for (const [o, msg] of [[{ id: 'com.other.app' }, /different app/], [{ version: '1.1.9' }, /version 1\.1\.9/], [{ codesign: 1 }, /signature/]] as const) {
      const where = tmp();
      await expect(prepareMacUpdate({ info, base, trustedPrefix: prefix, arch: 'arm64', bundleId: 'com.testflowinc.labflow', fetch, exec: tools(o).exec, tmp: where })).rejects.toThrow(msg);
      expect(fs.readdirSync(where)).toEqual([]);
    }
  });

  it('fails before downloading when the release has no zip for this arch or the checksum is wrong', async () => {
    const noX64 = { ...info, files: info.files.filter((f) => f.url.includes('arm64')) };
    await expect(prepareMacUpdate({ info: noX64, base, trustedPrefix: prefix, arch: 'x64', bundleId: 'b', fetch, exec: tools().exec, tmp: tmp() })).rejects.toThrow(/no x64 Mac build/);
    const where = tmp();
    await expect(prepareMacUpdate({ info, base, trustedPrefix: prefix, arch: 'x64', bundleId: 'b', fetch, exec: tools().exec, tmp: where })).rejects.toThrow(/checksum/);
    expect(fs.readdirSync(where)).toEqual([]);
  });
});

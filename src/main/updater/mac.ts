// macOS updates without code signing. electron-updater's MacUpdater hands the new app to Squirrel.Mac, which checks
// the new bundle's signature against the running app's designated requirement; an ad-hoc signature has no stable
// requirement, so that check fails. LabFlow does the Mac update itself instead:
//   1. download the zip for this arch named in latest-mac.yml and check its sha512 (download.ts);
//   2. unpack it with ditto into a private temp folder, check the bundle id, the version and the signature;
//   3. remove the quarantine flag, so Gatekeeper does not stop the relaunch;
//   4. only after the user clicks Restart to Update and LabFlow has quit, a small detached script swaps the bundles
//      and opens the new one. If the app's folder is not writable (or the app runs translocated or from the disk
//      image), LabFlow offers the release page instead.
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { downloadVerified, type FetchLike } from './download';
import { fileUrl, pickMacZip } from './feed';
import type { UpdateInfo } from './yml';

export type Exec = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

/** The .app bundle the running executable is in (…/LabFlow.app/Contents/MacOS/LabFlow), or null. */
// The bundle checks and the swap command handle macOS paths only, so they use path.posix: the same answer on every
// host, and the unit tests run them on the Linux and Windows CI runners too.
export function macBundleOf(execPath: string): string | null {
  const bundle = posix.resolve(execPath, '..', '..', '..');
  return bundle.endsWith('.app') && posix.basename(posix.dirname(execPath)) === 'MacOS' ? bundle : null;
}

export type SwapCheck =
  | { ok: true; target: string }
  | { ok: false; reason: 'not-bundle' | 'translocated' | 'disk-image' | 'not-writable' };

/** Whether LabFlow can replace its own bundle: it must be an .app in a folder this user can write. */
export function checkSwappable(execPath: string, writable: (p: string) => boolean): SwapCheck {
  const target = macBundleOf(execPath);
  if (!target) return { ok: false, reason: 'not-bundle' };
  if (target.includes('/AppTranslocation/')) return { ok: false, reason: 'translocated' };
  if (target.startsWith('/Volumes/') && !writable(posix.dirname(target))) return { ok: false, reason: 'disk-image' };
  if (!writable(posix.dirname(target)) || !writable(target)) return { ok: false, reason: 'not-writable' };
  return { ok: true, target };
}

export function fsWritable(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The swap script. It takes its paths as arguments (never pasted into the text), so a path with spaces or quotes is
 * safe. It waits for LabFlow to exit, moves the old bundle aside, moves the new one in, puts the old one back if
 * that fails, and opens whichever bundle is in place.
 */
export const SWAP_SCRIPT = `#!/bin/bash
# LabFlow update. Arguments: <pid> <app to replace> <new app> <work folder> <log file> <relaunch: 1 or 0>
set -u
PID="$1"; TARGET="$2"; NEW="$3"; WORK="$4"; LOG="$5"; RELAUNCH="$6"
log() { printf '%s %s\\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$*" >> "$LOG" 2>/dev/null; }
relaunch() { if [ "$RELAUNCH" = "1" ]; then /usr/bin/open "$TARGET"; fi; }
n=0
while kill -0 "$PID" 2>/dev/null; do
  n=$((n + 1))
  if [ "$n" -gt 1200 ]; then log "LabFlow did not quit within 2 minutes; the update was not installed."; exit 1; fi
  sleep 0.1
done
PARENT="$(dirname "$TARGET")"; NAME="$(basename "$TARGET")"
STAGE="$PARENT/.$NAME.update-new"; OLD="$PARENT/.$NAME.update-old"
rm -rf "$STAGE" "$OLD"
if ! mv "$NEW" "$STAGE"; then log "Could not move the new app beside $TARGET."; rm -rf "$STAGE"; relaunch; exit 1; fi
if ! mv "$TARGET" "$OLD"; then log "Could not move $TARGET aside."; rm -rf "$STAGE"; relaunch; exit 1; fi
if ! mv "$STAGE" "$TARGET"; then
  log "Could not move the new app into place; restoring the old one."
  mv "$OLD" "$TARGET"; rm -rf "$STAGE"; relaunch; exit 1
fi
/usr/bin/xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true
rm -rf "$OLD" "$WORK"
log "Updated $TARGET."
relaunch
exit 0
`;

export interface SwapRequest { pid: number; target: string; newApp: string; workDir: string; logFile: string; relaunch: boolean }

/** The script file and the argument list for /bin/bash. */
export function swapCommand(r: SwapRequest): { script: string; args: string[] } {
  const script = posix.join(r.workDir, 'swap.sh');
  return { script, args: [script, String(r.pid), r.target, r.newApp, r.workDir, r.logFile, r.relaunch ? '1' : '0'] };
}

export interface PreparedMacUpdate { app: string; workDir: string; version: string }

export interface PrepareOptions {
  info: UpdateInfo;
  base: string;
  trustedPrefix: string | null;
  arch: string;
  bundleId: string;
  fetch: FetchLike;
  exec: Exec;
  onProgress?(fraction: number): void;
  signal?: AbortSignal;
  /** Where the private work folder goes (tests). */
  tmp?: string;
}

async function plistValue(exec: Exec, plist: string, key: string): Promise<string> {
  const r = await exec('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist]);
  return r.code === 0 ? r.stdout.trim() : '';
}

/** Steps 1 to 3. Throws with a short reason; the work folder is removed on failure. */
export async function prepareMacUpdate(o: PrepareOptions): Promise<PreparedMacUpdate> {
  const zip = pickMacZip(o.info, o.arch);
  if (!zip) throw new Error(`no ${o.arch} Mac build in this release`);
  const workDir = await fs.promises.mkdtemp(join(o.tmp ?? tmpdir(), 'labflow-update-'));
  try {
    const zipPath = join(workDir, 'update.zip');
    await downloadVerified({ fetch: o.fetch, url: fileUrl(o.base, zip.url, o.trustedPrefix), dest: zipPath, sha512: zip.sha512,
      ...(typeof zip.size === 'number' ? { size: zip.size } : {}),
      ...(o.onProgress ? { onProgress: o.onProgress } : {}), ...(o.signal ? { signal: o.signal } : {}) });
    const outDir = join(workDir, 'app');
    const unzip = await o.exec('/usr/bin/ditto', ['-x', '-k', zipPath, outDir]);
    if (unzip.code !== 0) throw new Error(`could not unpack the update (${unzip.stderr.trim() || unzip.code})`);
    await fs.promises.rm(zipPath, { force: true });
    const apps = (await fs.promises.readdir(outDir)).filter((n) => n.endsWith('.app'));
    if (apps.length !== 1) throw new Error('the update does not hold one app');
    const app = join(outDir, apps[0]!);
    const plist = join(app, 'Contents', 'Info.plist');
    const id = await plistValue(o.exec, plist, 'CFBundleIdentifier');
    if (id !== o.bundleId) throw new Error(`the update is a different app (${id || 'no bundle id'})`);
    const version = await plistValue(o.exec, plist, 'CFBundleShortVersionString');
    if (version !== o.info.version) throw new Error(`the update is version ${version || '?'}, expected ${o.info.version}`);
    // Files LabFlow downloads itself are not quarantined, but a zip made on a Mac can carry the flag inside it.
    await o.exec('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', app]);
    const sig = await o.exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    if (sig.code !== 0) throw new Error(`the update's signature is broken (${sig.stderr.trim() || sig.code})`);
    return { app, workDir, version };
  } catch (e) {
    await fs.promises.rm(workDir, { recursive: true, force: true });
    throw e;
  }
}

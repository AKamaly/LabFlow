// Makes the Mac disk image from the packaged app with macOS's own hdiutil (no download).
//
//   node scripts/make-dmg.mjs [arm64|x64]
//
// Reads dist/mac-<arch>/LabFlow.app (dist/mac/LabFlow.app for x64) and writes dist/LabFlow-<version>-arm64.dmg or
// dist/LabFlow-<version>.dmg (x64), the names electron-builder's dmg target uses. The image holds the app and a link
// to /Applications. electron-builder's own dmg target needs its dmgbuild toolset, a download this Mac does not have
// cached; with it, `npx electron-builder --mac` makes the same files (see docs/INSTALL.md).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function dmgName(version, arch) {
  return arch === 'x64' ? `LabFlow-${version}.dmg` : `LabFlow-${version}-${arch}.dmg`;
}

export function appDir(arch) {
  return join(root, 'dist', arch === 'x64' ? 'mac' : `mac-${arch}`, 'LabFlow.app');
}

export function makeDmg(arch = 'arm64') {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const app = appDir(arch);
  if (!existsSync(app)) throw new Error(`No ${app}. Run: npx electron-builder --config electron-builder.config.cjs --mac --${arch} --dir`);
  const out = join(root, 'dist', dmgName(version, arch));
  const stage = mkdtempSync(join(tmpdir(), 'lf-dmg-'));
  try {
    // ditto keeps the signature, symlinks and extended attributes of the bundle.
    execFileSync('ditto', [app, join(stage, 'LabFlow.app')]);
    symlinkSync('/Applications', join(stage, 'Applications'));
    rmSync(out, { force: true });
    execFileSync('hdiutil', ['create', '-volname', 'LabFlow', '-srcfolder', stage, '-fs', 'HFS+', '-format', 'UDZO',
      '-imagekey', 'zlib-level=9', '-ov', out], { stdio: 'inherit' });
    execFileSync('hdiutil', ['verify', out], { stdio: 'ignore' });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return { file: out, bytes: statSync(out).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = makeDmg(process.argv[2] || 'arm64');
    console.log(`${r.file} (${(r.bytes / 1024 / 1024).toFixed(1)} MB)`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}

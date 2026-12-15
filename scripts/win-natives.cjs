// The Windows x64 native packages, staged for the Windows build.
//
// npm installs only the host's platform packages, so a Windows build made on a Mac had no koffi.node (native.call,
// the DAQ packs and the NI-VISA backend could not load). This script puts it, at the exact version
// package-lock.json pins, in build/win-natives/node_modules. The Windows build ships that folder as
// <resources>/node_modules (electron-builder.config.cjs win.extraResources): koffi finds
// resources\node_modules\@koromix\koffi-win32-x64 by plain Node resolution from inside app.asar.
//
// Where a package comes from, first match wins:
//   1. build/win-natives already holds it at that version.
//   2. node_modules holds it at that version (npm ci on Windows installs it).
//   3. `npm pack <name>@<version>` (a download), checked against the lockfile's sha512 integrity before use.
//
//   node scripts/win-natives.cjs          (electron-builder's beforePack hook runs it for --win)
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** The packages, the dependency that pins each, and the file that proves the copy is whole. */
const PACKAGES = [
  { name: '@koromix/koffi-win32-x64', parent: 'koffi', file: 'win32_x64/koffi.node' },
];

/** Each package's version, integrity and tarball URL from package-lock.json, checked against what its parent pins. */
function wantedPackages(root = ROOT, readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))) {
  const lock = readJson(path.join(root, 'package-lock.json'));
  return PACKAGES.map((p) => {
    const entry = lock.packages && lock.packages[`node_modules/${p.name}`];
    if (!entry || !entry.version || !entry.integrity) throw new Error(`package-lock.json has no entry for ${p.name}.`);
    const parent = lock.packages[`node_modules/${p.parent}`];
    const pinned = parent && parent.optionalDependencies && parent.optionalDependencies[p.name];
    if (pinned !== entry.version) {
      throw new Error(`${p.parent} pins ${p.name}@${pinned}, but package-lock.json has ${entry.version}. Run npm install.`);
    }
    return { ...p, version: entry.version, integrity: entry.integrity, resolved: entry.resolved };
  });
}

/** True when `bytes` match an npm integrity string ("sha512-<base64>"). */
function integrityMatches(bytes, integrity) {
  return String(integrity).split(/\s+/).some((one) => {
    const m = /^(sha\d+)-(.+)$/.exec(one);
    if (!m) return false;
    return crypto.createHash(m[1]).update(bytes).digest('base64') === m[2];
  });
}

/** The version in `dir`/package.json when `dir` holds the package whole (its proof file is there), else null. */
function versionAt(dir, file) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
    return fs.existsSync(path.join(dir, file)) ? v : null;
  } catch {
    return null;
  }
}

function runNpm(args, cwd) {
  // npm_execpath is npm-cli.js when this runs under npm; otherwise call npm itself (npm.cmd needs a shell on Windows).
  const cli = process.env.npm_execpath;
  if (cli && /npm-cli\.c?js$/.test(cli)) return execFileSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  const win = process.platform === 'win32';
  return execFileSync(win ? 'npm.cmd' : 'npm', args, { cwd, encoding: 'utf8', shell: win });
}

/** Downloads the exact tarball with npm pack, checks its integrity, and unpacks it into `dest`. */
function packInto(pkg, dest, cacheDir, log) {
  fs.mkdirSync(cacheDir, { recursive: true });
  log(`win-natives: npm pack ${pkg.name}@${pkg.version} (download)`);
  const out = JSON.parse(runNpm(['pack', `${pkg.name}@${pkg.version}`, '--json', '--pack-destination', '.'], cacheDir));
  const tgz = path.join(cacheDir, out[0].filename);
  try {
    if (!integrityMatches(fs.readFileSync(tgz), pkg.integrity)) {
      throw new Error(`${pkg.name}@${pkg.version}: the downloaded tarball does not match package-lock.json's integrity.`);
    }
    const unpack = path.join(cacheDir, 'unpack');
    fs.rmSync(unpack, { recursive: true, force: true });
    fs.mkdirSync(unpack, { recursive: true });
    // Relative names and a cwd: Git's tar on Windows reads "C:" in an argument as a remote host.
    execFileSync('tar', ['-xzf', path.relative(unpack, tgz).split(path.sep).join('/')], { cwd: unpack });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(path.join(unpack, 'package'), dest);
    fs.rmSync(unpack, { recursive: true, force: true });
  } finally {
    fs.rmSync(tgz, { force: true });
  }
}

/**
 * Stages every package into `<out>/node_modules`. Returns what it did per package. Throws when a package cannot be
 * staged: a Windows build without koffi.node must fail, not ship native calls that cannot load.
 */
function stageWinNatives({ root = ROOT, out = path.join(root, 'build', 'win-natives'), log = console.log, pack = packInto } = {}) {
  const done = [];
  for (const pkg of wantedPackages(root)) {
    const dest = path.join(out, 'node_modules', ...pkg.name.split('/'));
    if (versionAt(dest, pkg.file) === pkg.version) {
      done.push({ name: pkg.name, version: pkg.version, from: 'staged' });
      continue;
    }
    const installed = path.join(root, 'node_modules', ...pkg.name.split('/'));
    if (versionAt(installed, pkg.file) === pkg.version) {
      fs.rmSync(dest, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.cpSync(installed, dest, { recursive: true });
      done.push({ name: pkg.name, version: pkg.version, from: 'node_modules' });
    } else {
      pack(pkg, dest, path.join(out, '.cache'), log);
      done.push({ name: pkg.name, version: pkg.version, from: 'npm pack' });
    }
    if (versionAt(dest, pkg.file) !== pkg.version) throw new Error(`win-natives: ${pkg.name}@${pkg.version} has no ${pkg.file} after staging.`);
  }
  for (const d of done) log(`win-natives: ${d.name}@${d.version} (${d.from})`);
  return done;
}

/** The files a packaged Windows app must carry (after-pack.cjs checks them). */
function requiredWinFiles(resourcesDir) {
  return PACKAGES.map((p) => path.join(resourcesDir, 'node_modules', ...p.name.split('/'), ...p.file.split('/')));
}

module.exports = { PACKAGES, wantedPackages, integrityMatches, stageWinNatives, requiredWinFiles };

if (require.main === module) {
  try {
    stageWinNatives();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}

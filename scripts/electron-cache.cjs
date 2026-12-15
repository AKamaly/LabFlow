// The Electron zip for one platform and arch from the local Electron cache, so a packaging run makes no download
// when the zip is already there. electron-builder.config.cjs uses it as electronDist.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ELECTRON_VERSION = require('electron/package.json').version;

/** Path of the cached zip, or null when it is not cached (electron-builder then fetches it as usual). */
/** @electron/get's cache folder on this host: ELECTRON_CACHE, else the platform's own cache folder. */
function defaultCacheRoot(platform = process.platform, env = process.env, home = os.homedir()) {
  if (env.ELECTRON_CACHE) return env.ELECTRON_CACHE;
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'electron', 'Cache');
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', 'electron');
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'electron');
}

function cachedElectronZip(platform, arch, cacheRoot = defaultCacheRoot(), version = ELECTRON_VERSION) {
  const name = `electron-v${version}-${platform}-${arch}.zip`;
  if (fs.existsSync(path.join(cacheRoot, name))) return path.join(cacheRoot, name);
  let dirs = [];
  try { dirs = fs.readdirSync(cacheRoot); } catch { return null; }
  for (const d of dirs) {
    const p = path.join(cacheRoot, d, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

module.exports = { cachedElectronZip, defaultCacheRoot, ELECTRON_VERSION };

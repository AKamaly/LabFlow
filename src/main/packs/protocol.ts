// Serves pack renderer files (control components and their assets) at lfpack://<packId>/<path>.
// Only files inside a loaded pack's folder are served; '..', encoded or not, and links out of the folder are refused.
// Wired in packs-wiring.ts. The CSP allows lfpack: for styles and images only, not scripts (src/shared/csp.ts).
import fs from 'node:fs';
import path from 'node:path';
import { isInsidePath } from '../../engine/packs/manifest';
import { PACK_SCHEME } from '../../shared/catalog';

export { PACK_SCHEME };

export const PACK_SCHEME_PRIVILEGES = { scheme: PACK_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } };

const MIME: Record<string, string> = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2',
};

/** The file a pack URL names, or null when it is not a servable file inside a loaded pack. `dirs` maps pack id to folder. */
export function resolvePackAsset(url: string, dirs: Record<string, string>): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${PACK_SCHEME}:`) return null;
  const dir = Object.prototype.hasOwnProperty.call(dirs, u.hostname) ? dirs[u.hostname] : undefined;
  if (!dir) return null;
  // Check the raw path first: URL parsing would quietly fold '/../' away.
  const rawPath = url.slice(`${PACK_SCHEME}://${u.hostname}`.length).split(/[?#]/)[0];
  let rel: string;
  try {
    rel = rawPath.replace(/^\//, '').split('/').map(decodeURIComponent).join('/');
  } catch {
    return null;
  }
  if (!isInsidePath(rel) || !(path.extname(rel).toLowerCase() in MIME)) return null;
  const abs = path.join(dir, rel);
  try {
    const real = fs.realpathSync(abs);
    if (!real.startsWith(fs.realpathSync(dir) + path.sep) || !fs.statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  return abs;
}

/** A protocol.handle handler. `dirs` returns the folders of the packs the engine has loaded, by id. */
export function makePackProtocolHandler(dirs: () => Record<string, string>): (req: Request) => Promise<Response> {
  return async (req) => {
    const file = resolvePackAsset(req.url, dirs());
    if (!file) return new Response('Not found', { status: 404 });
    const body = await fs.promises.readFile(file);
    return new Response(body, { status: 200, headers: { 'content-type': MIME[path.extname(file).toLowerCase()], 'cache-control': 'no-cache' } });
  };
}

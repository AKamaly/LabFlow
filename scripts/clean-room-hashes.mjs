// Clean-room guard, step 1. Run once by hand, OUTSIDE the repo's tests:
//   node scripts/clean-room-hashes.mjs <reference-root> [out-file]
// Walks the reference folder and writes the SHA-256 of every file, one per line, sorted and with no paths, to
// out-file (default ../_inventory/sha256.txt, beside the repo). Nothing from it enters
// the repo. scripts/clean-room-guard.test.ts reads that list and fails if any repo or build file has a matching hash.
// Skipped at the top of the reference root: our own app and worktrees, the inventory folder and the plan.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_LIST = resolve(dirname(fileURLToPath(import.meta.url)), '../../_inventory/sha256.txt');
export const TOP_LEVEL_SKIP = new Set(['app', 'wt', '_inventory', 'public-vis', 'plan.md', '.git', 'node_modules']);
/** SHA-256 of an empty file: never counted as a match, since any empty file would collide. */
export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Hashes of every regular file under `root` (symlinks are not followed), sorted and unique. */
export function hashTree(root, skipTop = TOP_LEVEL_SKIP) {
  const out = new Set();
  const walk = (dir, top) => {
    for (const name of readdirSync(dir)) {
      if (top && skipTop.has(name)) continue;
      const p = join(dir, name);
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p, false);
      else if (st.isFile()) out.add(sha256File(p));
    }
  };
  walk(root, true);
  return [...out].sort();
}

/**
 * Build files that hit the list but are byte-identical, with the same file name, to a file in one of `upstreamRoots`
 * (our own node_modules, which holds Electron's download under electron/dist). These are third-party files that NI
 * also redistributes (project policy, 2026-12-14). Returns the exempted build paths mapped to the upstream copy.
 */
export function identicalUpstreamCopies(buildHits, upstreamRoots) {
  const want = new Map();
  for (const f of buildHits) {
    const name = f.split(/[\\/]/).pop();
    if (!want.has(name)) want.set(name, []);
    want.get(name).push(f);
  }
  const out = new Map();
  const walk = (dir) => {
    let names;
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      const p = join(dir, name);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (st.isFile() && want.has(name)) {
        const h = sha256File(p);
        for (const f of want.get(name)) if (!out.has(f) && sha256File(f) === h) out.set(f, p);
      }
    }
  };
  for (const r of upstreamRoots) walk(r);
  return out;
}

/**
 * Build files that are byte-identical, with the same file name, to a member of one of Electron's own downloads
 * (`zips`: electron-v<our exact version>-<platform>.zip from Electron's cache). Read with the system unzip.
 */
export function identicalZipCopies(buildHits, zips) {
  const out = new Map();
  for (const z of zips) {
    let members;
    try { members = execFileSync('unzip', ['-Z1', z], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean); } catch { continue; }
    for (const f of buildHits) {
      if (out.has(f)) continue;
      const name = f.split(/[\\/]/).pop();
      for (const mem of members.filter((x) => x.split('/').pop() === name)) {
        const bytes = execFileSync('unzip', ['-p', z, mem], { maxBuffer: 256 << 20 });
        if (createHash('sha256').update(bytes).digest('hex') === sha256File(f)) { out.set(f, `${z}!${mem}`); break; }
      }
    }
  }
  return out;
}

/** Electron's cached downloads for exactly this Electron version (the zips electron-builder packs from). */
export function electronZips(electronVersion, cacheDir = join(homedir(), 'Library/Caches/electron')) {
  const out = [];
  const walk = (dir) => {
    let names;
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names) {
      const p = join(dir, n);
      if (lstatSync(p).isDirectory()) walk(p);
      else if (n.startsWith(`electron-v${electronVersion}-`) && n.endsWith('.zip')) out.push(p);
    }
  };
  walk(cacheDir);
  return out.sort();
}

/** Parses a hash list: one hex SHA-256 per line (a first column is enough), blank lines and # comments ignored. */
export function parseHashList(text) {
  const out = new Set();
  for (const line of text.split(/\r?\n/)) {
    const tok = line.trim().split(/\s+/)[0] ?? '';
    if (/^[0-9a-f]{64}$/i.test(tok)) out.add(tok.toLowerCase());
  }
  out.delete(EMPTY_SHA256);
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, outFile = DEFAULT_LIST] = process.argv.slice(2);
  if (!root) {
    console.error('Usage: node scripts/clean-room-hashes.mjs <reference-root> [out-file]');
    process.exit(2);
  }
  const hashes = hashTree(resolve(root));
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, `${hashes.join('\n')}\n`);
  console.log(`Wrote ${hashes.length} hashes to ${outFile}`);
}

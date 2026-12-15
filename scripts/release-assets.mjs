// Release files for a GitHub release of LabFlow. Used by .github/workflows/release.yml and by hand.
//
//   node scripts/release-assets.mjs check-version v1.1.0         the tag must match package.json's version
//   node scripts/release-assets.mjs collect <artifacts> <out>    flatten the per-platform build folders into <out>,
//                                                                 merge the two latest-mac.yml, write SHA256SUMS.txt
//   node scripts/release-assets.mjs sums <dir>                   write <dir>/SHA256SUMS.txt for the release files in it
//
// The update feeds (latest*.yml) must be attached with the installers, zips and blockmaps, or the updater in the
// installed copies finds nothing. Node 24 runs the TypeScript feed reader below directly (type stripping).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeUpdateInfos, parseUpdateYml, stringifyUpdateYml } from '../src/main/updater/yml.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The files a release carries: installers, update zips, blockmaps and the update feeds. */
export const RELEASE_FILE = /\.(dmg|zip|exe|AppImage|deb|blockmap)$|^latest(-[\w-]+)?\.yml$/;
export const SUMS = 'SHA256SUMS.txt';

export function checkVersion(tag, version) {
  const want = String(tag).replace(/^refs\/tags\//, '');
  if (want !== `v${version}`) throw new Error(`The tag ${want} does not match package.json version ${version} (expected v${version}).`);
}

export function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** SHA256SUMS.txt in the `sha256sum` format ("<hex>  <name>"), sorted by name. */
export function writeSums(dir) {
  const names = fs.readdirSync(dir).filter((n) => n !== SUMS && RELEASE_FILE.test(n) && fs.statSync(path.join(dir, n)).isFile()).sort();
  if (!names.length) throw new Error(`No release files in ${dir}.`);
  const text = names.map((n) => `${sha256(path.join(dir, n))}  ${n}`).join('\n') + '\n';
  fs.writeFileSync(path.join(dir, SUMS), text);
  return names;
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/**
 * Copies every release file under `artifactsDir` (one folder per build job) into `outDir`. latest-mac.yml comes once
 * from each Mac build (arm64 and x64); they are merged into one that lists both zips. Any other name that appears
 * twice must be the same bytes.
 */
export function collect(artifactsDir, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const macFeeds = [];
  for (const file of walk(artifactsDir)) {
    const name = path.basename(file);
    if (!RELEASE_FILE.test(name)) continue;
    if (name === 'latest-mac.yml') {
      macFeeds.push(parseUpdateYml(fs.readFileSync(file, 'utf8')));
      continue;
    }
    const dest = path.join(outDir, name);
    if (fs.existsSync(dest)) {
      if (sha256(dest) !== sha256(file)) throw new Error(`Two different files are named ${name}.`);
      continue;
    }
    fs.copyFileSync(file, dest);
  }
  if (macFeeds.length) fs.writeFileSync(path.join(outDir, 'latest-mac.yml'), stringifyUpdateYml(mergeUpdateInfos(macFeeds)));
  return writeSums(outDir);
}

function main(argv) {
  const [cmd, a, b] = argv;
  if (cmd === 'check-version') {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    checkVersion(a, version);
    console.log(`Tag ${a} matches version ${version}.`);
  } else if (cmd === 'collect' && a && b) {
    const names = collect(path.resolve(a), path.resolve(b));
    console.log(`${b}: ${names.length} release files and ${SUMS}:\n  ${names.join('\n  ')}`);
  } else if (cmd === 'sums' && a) {
    const names = writeSums(path.resolve(a));
    console.log(`${path.join(a, SUMS)}: ${names.length} files.`);
  } else {
    throw new Error('Usage: release-assets.mjs check-version <tag> | collect <artifacts> <out> | sums <dir>');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}

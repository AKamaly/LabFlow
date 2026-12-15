#!/usr/bin/env node
// The lf command line router. The commands are TypeScript in src/cli; this file bundles them once per run
// (rolldown, already a dev dependency) and calls main(). Add a command in src/cli/index.ts, not here.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// The bundle lives under node_modules so the packages left external (native modules) resolve from there.
const cache = join(root, 'node_modules', '.cache');
await mkdir(cache, { recursive: true });
const dir = await mkdtemp(join(cache, 'lf-cli-'));
let code = 1;
try {
  const { build } = await import('rolldown');
  const file = join(dir, 'lf-cli.mjs');
  await build({
    input: join(root, 'src/cli/index.ts'),
    cwd: root,
    platform: 'node',
    logLevel: 'silent',
    // One file: the session pool loads transports with dynamic imports. Native modules stay external.
    external: [/^(serialport|@serialport\/.*|usb|bonjour-service|pg|koffi)$/],
    output: { file, format: 'esm', codeSplitting: false },
  });
  const { main } = await import(pathToFileURL(file).href);
  code = await main(process.argv.slice(2), {
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
  });
} catch (e) {
  process.stderr.write(`lf: ${e instanceof Error ? e.message : String(e)}\n`);
} finally {
  await rm(dir, { recursive: true, force: true });
}
process.exit(code);

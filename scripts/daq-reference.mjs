// Writes docs/daq-node-reference.md: the nodes of the bundled DAQ packs, in the same format as
// docs/node-reference.md (which covers the core pack only).
// Run: node scripts/daq-reference.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = { configFile: false, root, logLevel: 'error' };
const { module: registry } = await runnerImport(join(root, 'src/engine/registry.ts'), config);
const { module: packs } = await runnerImport(join(root, 'src/engine/packs/index.ts'), config);
const { module: bundled } = await runnerImport(join(root, 'src/engine/packs/bundled.ts'), config);
const reg = new registry.NodeRegistry();
for (const p of bundled.bundledPacks()) packs.registerBundledPack(p.manifest, p.definition, reg);
const out = join(root, 'docs/daq-node-reference.md');
writeFileSync(out, registry.renderNodeReference(reg).replace(/^# .*$/m, '# DAQ pack node reference').replace('node scripts/node-reference.mjs', 'node scripts/daq-reference.mjs'));
console.log(`Wrote ${out} (${reg.list().length} nodes)`);

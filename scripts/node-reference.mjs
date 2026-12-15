// Writes docs/node-reference.md from the node catalog: one section per category,
// with each node's kind, title, ports (with type labels) and doc paragraph.
//
// Run: node scripts/node-reference.mjs
// The TypeScript catalog is loaded through Vite's module runner, so no build step is needed.
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = { configFile: false, root, logLevel: 'error' };

const { module: registry } = await runnerImport(join(root, 'src/engine/registry.ts'), config);
const reg = new registry.NodeRegistry();

const nodesIndex = join(root, 'src/engine/nodes/index.ts');
if (existsSync(nodesIndex)) {
  const { module: nodes } = await runnerImport(nodesIndex, config);
  nodes.registerAll(reg);
}

// Structure kinds built by the compiler from their own modules (src/engine/structures/kinds.ts).
let structures = '';
const kindsFile = join(root, 'src/engine/structures/kinds.ts');
if (existsSync(kindsFile)) {
  const { module: kinds } = await runnerImport(kindsFile, config);
  const defs = kinds.structureKindIds().map((k) => kinds.structureKind(k)).filter((d) => !reg.get(d.kind));
  if (defs.length) {
    structures = ['', '## Structures and calls built by the compiler', '',
      ...defs.sort((a, b) => a.kind.localeCompare(b.kind)).flatMap((d) => [`### ${d.title} (\`${d.kind}\`)`, '', d.doc, ''])].join('\n');
  }
}

const out = join(root, 'docs/node-reference.md');
writeFileSync(out, registry.renderNodeReference(reg) + structures);
console.log(`Wrote ${out} (${reg.list().length} nodes)`);

// Writes templates/*.lftpl/ from src/main/template-sources.ts.
// Run: node scripts/make-templates.mjs
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { module: src } = await runnerImport(join(root, 'src/main/template-sources.ts'), { configFile: false, root, logLevel: 'error' });
for (const [folder, files] of Object.entries(src.templateSources())) {
  const dir = join(root, 'templates', folder);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  console.log(`Wrote ${dir} (${Object.keys(files).length} files)`);
}

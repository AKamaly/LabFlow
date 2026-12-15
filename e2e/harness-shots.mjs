// Screenshots the dev harness pages into e2e/screenshots/. Run: node e2e/harness-shots.mjs [hash,hash] (default: all)
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'e2e/screenshots');
mkdirSync(out, { recursive: true });

// LF_HARNESS_PORT picks another port when 5199 is taken (for example by another worktree's harness).
const port = Number(process.env.LF_HARNESS_PORT ?? 5199);
const server = await createServer({ configFile: resolve(root, 'e2e/harness.vite.config.ts'), server: { port, strictPort: true } });
await server.listen();
const base = `http://localhost:${port}/harness.html`;
// Set LF_CHROMIUM to an existing Chromium binary when the Playwright-pinned browser is not installed.
const browser = await chromium.launch(process.env.LF_CHROMIUM ? { executablePath: process.env.LF_CHROMIUM } : {});
try {
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 640 }, colorScheme: scheme, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('pageerror', e.message));
    page.on('console', (m) => m.type() === 'error' && console.error('console', m.text()));
    const shots = [['panel','panel-editor'], ['run','panel-run'], ['chart','chart-sine'], ['quickadd','quick-add'], ['palettes','palettes'], ['compare','compare-window'], ['git','git-panel'], ['tree','project-tree'], ['find','find'], ['instruments','instruments-window'], ['cleanup','clean-up'], ['analyzer','analyzer-panel'], ['tests','test-explorer'], ['packs','pack-manager'], ['packs-install','pack-install-card'], ['composite','composite-controls'], ['help','help-window'], ['context','context-help'], ['examples','examples-browser'], ['class','class-editor'], ['tree-classes','project-tree-classes'], ['structure-settings','structure-settings']]
      .filter(([hash]) => !process.argv[2] || process.argv[2].split(',').includes(hash));
    for (const [hash, name] of shots) {
      await page.goto(`${base}#${hash}`);
      await page.reload();
      await page.waitForTimeout(hash === 'chart' ? 2500 : 700);
      await page.screenshot({ path: resolve(out, `${name}${scheme === 'dark' ? '-dark' : ''}.png`) });
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  await server.close();
}
